"use client";

import { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Shield,
  Sparkles,
  Trash2,
  Unlock,
  Users,
} from "lucide-react";
import {
  GeminiImportPanel,
  type GeminiImportPayload,
  type GeminiMetaInfo,
} from "@/components/GeminiImportPanel";
import type {
  GameweekDetail,
  GameweekSummary,
  GroundingSource,
  PlayerItem,
  SessionUser,
  SquadPlayerItem,
  TeamItem,
} from "@/components/types";

interface AdminViewProps {
  session: SessionUser;
  players: PlayerItem[];
  gameweeks: GameweekSummary[];
  teams: TeamItem[];
  squadsByTeam: Record<string, SquadPlayerItem[]>;
  squadsLastRefreshedAt: string | null;
  onRefreshGlobal: () => Promise<void>;
}

interface FixtureEditRow {
  score: string;
  scorers: string;
  ownGoals: string;
  status: string;
  kickoff: string;
  resultSource: string;
  isAiDraft?: boolean;
}

interface NewFixtureRow {
  homeTeam: string;
  awayTeam: string;
  kickoff: string;
}

interface SquadDraftPreview {
  teamId: number;
  teamName: string;
  players: Array<{ name: string; position: string | null; shirtNumber: number | null }>;
  diff: { added: string[]; removed: string[]; kept: number };
  sources: GroundingSource[];
  warnings: string[];
  model: string;
  mode: "search" | "paste" | "image";
}

function toDatetimeLocalValue(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromDatetimeLocalValue(val: string): string | null {
  if (!val.trim()) return null;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

export function AdminView({
  session,
  players,
  gameweeks,
  teams,
  squadsByTeam,
  squadsLastRefreshedAt,
  onRefreshGlobal,
}: AdminViewProps) {
  const [tab, setTab] = useState<"scores" | "newweek" | "squads" | "pins">("scores");
  const [statusMsg, setStatusMsg] = useState<{ type: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // ==================== TAB 1: SCORES & LOCKS STATE ====================
  const defaultWk =
    gameweeks.find((g) => !g.isCompleted)?.weekNumber ??
    gameweeks[gameweeks.length - 1]?.weekNumber ??
    16;
  const [adminWeek, setAdminWeek] = useState<number>(defaultWk);
  const [wkDetail, setWkDetail] = useState<GameweekDetail | null>(null);
  const [deadlineInput, setDeadlineInput] = useState("");
  const [fixtureEdits, setFixtureEdits] = useState<Record<number, FixtureEditRow>>({});
  const [resultsMeta, setResultsMeta] = useState<GeminiMetaInfo | null>(null);
  const [hasUnsavedAiResults, setHasUnsavedAiResults] = useState(false);

  // Admin Pick Override state
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [overridePlayerId, setOverridePlayerId] = useState<number>(players[0]?.id || 0);
  const [overrideDraft, setOverrideDraft] = useState<
    Record<number, { home: string; away: string; scorer: string }>
  >({});

  // ==================== TAB 2: NEW GAMEWEEK STATE ====================
  const nextAvailableWeek = Math.min(
    38,
    (gameweeks[gameweeks.length - 1]?.weekNumber || 16) + 1
  );
  const [newWeekNum, setNewWeekNum] = useState<number>(nextAvailableWeek);
  const [newWeekDeadline, setNewWeekDeadline] = useState<string>("");
  const [newFixtures, setNewFixtures] = useState<NewFixtureRow[]>(
    Array.from({ length: 10 }, () => ({ homeTeam: "", awayTeam: "", kickoff: "" }))
  );
  const [fixturesMeta, setFixturesMeta] = useState<GeminiMetaInfo | null>(null);

  // ==================== TAB 3: SQUADS STATE ====================
  const [selectedTeamName, setSelectedTeamName] = useState<string>(teams[0]?.name || "Arsenal");
  const [newSquadName, setNewSquadName] = useState("");
  const [newSquadPos, setNewSquadPos] = useState("Attacker");
  const [squadDraft, setSquadDraft] = useState<SquadDraftPreview | null>(null);
  const [squadMeta, setSquadMeta] = useState<GeminiMetaInfo | null>(null);
  const [batchProgress, setBatchProgress] = useState<{
    running: boolean;
    current: number;
    total: number;
    currentTeam: string;
    succeeded: number;
    failed: string[];
  } | null>(null);
  const [batchMode, setBatchMode] = useState<"merge" | "replace">("merge");
  const batchCancelRef = useRef(false);

  // ==================== TAB 4: PINS STATE ====================
  const [pinMap, setPinMap] = useState<Record<number, string | null>>({});
  const [showPins, setShowPins] = useState(true);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  function buildOverrideDraft(
    detail: GameweekDetail | null,
    playerId: number
  ): Record<number, { home: string; away: string; scorer: string }> {
    if (!detail || !playerId) return {};
    const playerPreds = detail.allPredictions?.[playerId] || {};
    const next: Record<number, { home: string; away: string; scorer: string }> = {};
    for (const fx of detail.fixtures) {
      const cell = playerPreds[fx.id];
      if (cell?.predictedScore) {
        const [h = "", a = ""] = cell.predictedScore.split("-");
        next[fx.id] = {
          home: h,
          away: a,
          scorer: cell.predictedScorer || (h === "0" && a === "0" ? "NGS" : ""),
        };
      } else {
        next[fx.id] = { home: "", away: "", scorer: "" };
      }
    }
    return next;
  }

  function applyWeekDetailState(data: GameweekDetail, targetOverridePlayerId: number) {
    setWkDetail(data);
    setDeadlineInput(toDatetimeLocalValue(data.gameweek.deadlineAt));
    setResultsMeta(null);
    setHasUnsavedAiResults(false);
    const edits: Record<number, FixtureEditRow> = {};
    for (const fx of data.fixtures) {
      edits[fx.id] = {
        score: fx.actualScore || "",
        scorers: fx.actualScorers.join(", "),
        ownGoals: (fx.ownGoals || []).join(", "),
        status: fx.status || "NS",
        kickoff: toDatetimeLocalValue(fx.kickoffAt),
        resultSource: fx.resultSource || "manual",
        isAiDraft: false,
      };
    }
    setFixtureEdits(edits);
    setOverrideDraft(buildOverrideDraft(data, targetOverridePlayerId));
  }

  async function loadAdminPins() {
    try {
      const res = await fetch("/api/admin/pins", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        players?: Array<{ playerId: number; pin: string | null }>;
      };
      const next: Record<number, string | null> = {};
      for (const p of data.players || []) {
        next[p.playerId] = p.pin;
      }
      setPinMap(next);
    } catch {
      // handled silently
    }
  }

  useEffect(() => {
    if (tab !== "pins") return;
    let active = true;
    fetch("/api/admin/pins", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { players?: Array<{ playerId: number; pin: string | null }> } | null) => {
        if (!active || !data) return;
        const next: Record<number, string | null> = {};
        for (const p of data.players || []) {
          next[p.playerId] = p.pin;
        }
        setPinMap(next);
      })
      .catch(() => {
        // handled silently
      });
    return () => {
      active = false;
    };
  }, [tab]);

  async function loadAdminWeek(wk: number) {
    try {
      const res = await fetch(`/api/gameweeks/${wk}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as GameweekDetail;
      applyWeekDetailState(data, overridePlayerId);
    } catch {
      // handled silently
    }
  }

  useEffect(() => {
    let active = true;
    fetch(`/api/gameweeks/${adminWeek}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: GameweekDetail | null) => {
        if (!active || !data) return;
        applyWeekDetailState(data, players[0]?.id || 0);
      })
      .catch(() => {
        // handled silently
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminWeek]);

  // ==================== TAB 1 ACTIONS ====================
  async function fetchResultsDraftWithGemini(payload?: GeminiImportPayload) {
    if (!wkDetail) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/admin/gemini", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          task: "results",
          weekNumber: adminWeek,
          rawText: payload?.rawText,
          image: payload?.image,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error || "Gemini results lookup failed." });
        return;
      }

      const incoming = (data.results || []) as Array<{
        fixtureId: number;
        actualScore: string;
        regularScorers: string[];
        ownGoals: string[];
        status: string;
        kickoffAt: string | null;
      }>;

      let changedCount = 0;
      setFixtureEdits((prev) => {
        const next = { ...prev };
        for (const item of incoming) {
          const existing = next[item.fixtureId];
          if (!existing) continue;
          const hasScoreOrStatus =
            item.actualScore.length > 0 || item.status !== "NS" || Boolean(item.kickoffAt);
          if (!hasScoreOrStatus) continue;
          changedCount += 1;
          next[item.fixtureId] = {
            score: item.actualScore || existing.score,
            scorers:
              item.actualScore.length > 0
                ? item.regularScorers.join(", ")
                : existing.scorers,
            ownGoals:
              item.actualScore.length > 0
                ? item.ownGoals.join(", ")
                : existing.ownGoals,
            status: item.status || existing.status,
            kickoff: item.kickoffAt ? toDatetimeLocalValue(item.kickoffAt) : existing.kickoff,
            resultSource: "gemini",
            isAiDraft: true,
          };
        }
        return next;
      });

      setResultsMeta({
        model: data.model,
        mode: data.mode,
        sources: data.sources || [],
        warnings: data.warnings || [],
      });
      setHasUnsavedAiResults(changedCount > 0);
      setStatusMsg({
        type: "ok",
        text:
          changedCount > 0
            ? `Gemini loaded draft results for ${changedCount} fixture${changedCount === 1 ? "" : "s"}. Review the table below and click "Save WK${adminWeek} Changes" to publish.`
            : `Gemini checked WK${adminWeek} and found no played matches yet.`,
      });
    } catch {
      setStatusMsg({ type: "error", text: "Network error contacting Gemini." });
    } finally {
      setBusy(false);
    }
  }

  async function saveWeekAndScores() {
    if (!wkDetail) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const fixturesPayload = wkDetail.fixtures.map((fx) => {
        const ed = fixtureEdits[fx.id];
        const score = ed?.score.trim() || "";
        const source = ed?.isAiDraft ? "gemini" : "manual";
        return {
          id: fx.id,
          actualScore: score,
          actualScorers: (ed?.scorers || "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          ownGoals: (ed?.ownGoals || "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          status: score ? (ed?.status && ed.status !== "NS" ? ed.status : "FT") : ed?.status || "NS",
          kickoffAt: fromDatetimeLocalValue(ed?.kickoff || ""),
          resultSource: source,
          manualOverride: !ed?.isAiDraft && score.length > 0,
        };
      });

      const res = await fetch(`/api/gameweeks/${adminWeek}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deadlineAt: fromDatetimeLocalValue(deadlineInput),
          markSynced: hasUnsavedAiResults,
          fixtures: fixturesPayload,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error || "Failed to save." });
        return;
      }
      setHasUnsavedAiResults(false);
      setStatusMsg({ type: "ok", text: `Saved WK${adminWeek} deadline, kickoffs, and match scores.` });
      await loadAdminWeek(adminWeek);
      await onRefreshGlobal();
    } catch {
      setStatusMsg({ type: "error", text: "Network error while saving." });
    } finally {
      setBusy(false);
    }
  }

  async function toggleWeekFlag(field: "isLocked" | "isCompleted", value: boolean) {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/gameweeks/${adminWeek}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: value }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error || "Update failed." });
        return;
      }
      setStatusMsg({
        type: "ok",
        text:
          field === "isLocked"
            ? value
              ? `WK${adminWeek} is now locked — picks are revealed.`
              : `WK${adminWeek} unlocked — players can submit picks.`
            : value
              ? `WK${adminWeek} marked complete.`
              : `WK${adminWeek} reopened.`,
      });
      await loadAdminWeek(adminWeek);
      await onRefreshGlobal();
    } finally {
      setBusy(false);
    }
  }

  async function unlockPlayerSubmission(playerId: number, playerName: string) {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/admin/pins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "unlock_submission",
          playerId,
          weekNumber: adminWeek,
        }),
      });
      if (!res.ok) {
        const d = await res.json();
        setStatusMsg({ type: "error", text: d.error || "Unlock failed." });
        return;
      }
      setStatusMsg({
        type: "ok",
        text: `Unlocked ${playerName}'s WK${adminWeek} card so they can resubmit.`,
      });
      await loadAdminWeek(adminWeek);
    } finally {
      setBusy(false);
    }
  }

  async function savePlayerOverridePicks() {
    if (!wkDetail || !overridePlayerId) return;
    const picks = wkDetail.fixtures.map((fx) => {
      const d = overrideDraft[fx.id] || { home: "", away: "", scorer: "" };
      const score = `${d.home.trim()}-${d.away.trim()}`;
      const scorer = d.home.trim() === "0" && d.away.trim() === "0" ? "NGS" : d.scorer.trim();
      return { fixtureId: fx.id, predictedScore: score, predictedScorer: scorer };
    });

    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/gameweeks/${adminWeek}/predictions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetPlayerId: overridePlayerId, picks }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error || "Could not save player override." });
        return;
      }
      const targetName = players.find((p) => p.id === overridePlayerId)?.name || "player";
      setStatusMsg({
        type: "ok",
        text: `Saved WK${adminWeek} picks for ${targetName}.`,
      });
      await loadAdminWeek(adminWeek);
      await onRefreshGlobal();
    } catch {
      setStatusMsg({ type: "error", text: "Network error saving override picks." });
    } finally {
      setBusy(false);
    }
  }

  // ==================== TAB 2 ACTIONS (NEW GAMEWEEK) ====================
  async function fetchFixturesDraftWithGemini(payload?: GeminiImportPayload) {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/admin/gemini", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          task: "fixtures",
          weekNumber: newWeekNum,
          rawText: payload?.rawText,
          image: payload?.image,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error || "Gemini fixture lookup failed." });
        return;
      }

      const list = (data.fixtures || []) as Array<{
        homeTeam: string;
        awayTeam: string;
        kickoffAt: string | null;
      }>;

      if (list.length > 0) {
        setNewFixtures(
          list.map((fx) => ({
            homeTeam: fx.homeTeam,
            awayTeam: fx.awayTeam,
            kickoff: toDatetimeLocalValue(fx.kickoffAt),
          }))
        );
      }
      if (data.earliestKickoff) {
        setNewWeekDeadline(toDatetimeLocalValue(data.earliestKickoff));
      }

      setFixturesMeta({
        model: data.model,
        mode: data.mode,
        sources: data.sources || [],
        warnings: data.warnings || [],
      });

      setStatusMsg({
        type: "ok",
        text: `Gemini populated ${list.length} draft fixtures for WK${newWeekNum}. Review them below and click "Save WK${newWeekNum}" when ready.`,
      });
    } catch {
      setStatusMsg({ type: "error", text: "Network error contacting Gemini." });
    } finally {
      setBusy(false);
    }
  }

  async function saveNewGameweek() {
    const filled = newFixtures
      .filter((f) => f.homeTeam && f.awayTeam)
      .map((f) => ({
        homeTeam: f.homeTeam,
        awayTeam: f.awayTeam,
        kickoffAt: fromDatetimeLocalValue(f.kickoff),
      }));

    if (filled.length === 0) {
      setStatusMsg({
        type: "error",
        text: "Add at least one fixture or populate a draft with Gemini first.",
      });
      return;
    }

    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/gameweeks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          weekNumber: newWeekNum,
          deadlineAt: fromDatetimeLocalValue(newWeekDeadline),
          fixtures: filled,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error || "Could not create gameweek." });
        return;
      }
      setStatusMsg({
        type: "ok",
        text: `Gameweek ${data.weekNumber} saved with ${data.count} fixtures.`,
      });
      setFixturesMeta(null);
      await onRefreshGlobal();
      setAdminWeek(data.weekNumber);
      setTab("scores");
    } finally {
      setBusy(false);
    }
  }

  // ==================== TAB 3 ACTIONS (SQUADS) ====================
  async function fetchClubSquadDraft(payload?: GeminiImportPayload) {
    const team = teams.find((t) => t.name === selectedTeamName);
    if (!team) return;

    setBusy(true);
    setStatusMsg(null);
    setSquadDraft(null);
    try {
      const res = await fetch("/api/admin/gemini", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          task: "squad",
          teamId: team.id,
          rawText: payload?.rawText,
          image: payload?.image,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error || "Gemini squad lookup failed." });
        return;
      }
      const draft: SquadDraftPreview = {
        teamId: team.id,
        teamName: team.name,
        players: data.players || [],
        diff: data.diff || { added: [], removed: [], kept: 0 },
        sources: data.sources || [],
        warnings: data.warnings || [],
        model: data.model,
        mode: data.mode,
      };
      setSquadDraft(draft);
      setSquadMeta({
        model: data.model,
        mode: data.mode,
        sources: data.sources || [],
        warnings: data.warnings || [],
      });
      setStatusMsg({
        type: "ok",
        text: `Gemini found ${draft.players.length} squad players for ${team.name} (+${draft.diff.added.length} new, -${draft.diff.removed.length} removed). Review and choose Merge or Replace below.`,
      });
    } catch {
      setStatusMsg({ type: "error", text: "Network error contacting Gemini." });
    } finally {
      setBusy(false);
    }
  }

  async function applySquadDraft(mode: "merge" | "replace") {
    if (!squadDraft) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/admin/squads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "apply_squad",
          teamId: squadDraft.teamId,
          mode,
          players: squadDraft.players,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error || "Failed to apply squad." });
        return;
      }
      setStatusMsg({
        type: "ok",
        text: `Applied ${squadDraft.teamName} squad (${mode === "replace" ? "replaced" : "merged"} ${data.upserted} players).`,
      });
      setSquadDraft(null);
      await onRefreshGlobal();
    } finally {
      setBusy(false);
    }
  }

  async function refreshAllClubsBatched() {
    if (teams.length === 0) return;
    batchCancelRef.current = false;
    setBusy(true);
    setStatusMsg(null);
    setSquadDraft(null);

    let succeeded = 0;
    const failed: string[] = [];

    for (let i = 0; i < teams.length; i++) {
      if (batchCancelRef.current) break;
      const team = teams[i];
      setBatchProgress({
        running: true,
        current: i + 1,
        total: teams.length,
        currentTeam: team.name,
        succeeded,
        failed: [...failed],
      });

      try {
        const res = await fetch("/api/admin/gemini", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ task: "squad", teamId: team.id }),
        });
        const data = await res.json();
        if (!res.ok || !Array.isArray(data.players) || data.players.length === 0) {
          failed.push(team.name);
          continue;
        }

        // Safety guard: never wipe a club if Gemini returned a suspiciously small list
        const effectiveMode =
          batchMode === "replace" && data.players.length >= 12 ? "replace" : "merge";

        const applyRes = await fetch("/api/admin/squads", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "apply_squad",
            teamId: team.id,
            mode: effectiveMode,
            players: data.players,
          }),
        });
        if (!applyRes.ok) {
          failed.push(team.name);
          continue;
        }
        succeeded += 1;
      } catch {
        failed.push(team.name);
      }
    }

    setBatchProgress(null);
    setBusy(false);
    await onRefreshGlobal();
    setStatusMsg({
      type: failed.length === 0 ? "ok" : "error",
      text: batchCancelRef.current
        ? `Stopped early: updated ${succeeded} clubs.`
        : failed.length === 0
          ? `Refreshed all ${succeeded} Premier League squads with Gemini (${batchMode} mode).`
          : `Refreshed ${succeeded}/${teams.length} clubs. Failed: ${failed.join(", ")}.`,
    });
  }

  async function addManualSquadPlayer(e: React.FormEvent) {
    e.preventDefault();
    const team = teams.find((t) => t.name === selectedTeamName);
    if (!team || !newSquadName.trim()) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/admin/squads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_player",
          teamId: team.id,
          playerName: newSquadName.trim(),
          position: newSquadPos,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error || "Could not add player." });
        return;
      }
      setNewSquadName("");
      setStatusMsg({ type: "ok", text: `Added ${newSquadName.trim()} to ${team.name}.` });
      await onRefreshGlobal();
    } finally {
      setBusy(false);
    }
  }

  async function removeSquadPlayer(squadPlayerId: number, name: string) {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/admin/squads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "remove_player", squadPlayerId }),
      });
      if (!res.ok) {
        const d = await res.json();
        setStatusMsg({ type: "error", text: d.error || "Remove failed." });
        return;
      }
      setStatusMsg({ type: "ok", text: `Removed ${name} from ${selectedTeamName}.` });
      await onRefreshGlobal();
    } finally {
      setBusy(false);
    }
  }

  // ==================== TAB 4 ACTIONS (PINS) ====================
  async function regeneratePin(playerId?: number) {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/admin/pins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          playerId ? { action: "regenerate_one", playerId } : { action: "regenerate_all" }
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error || "Could not generate PIN." });
        return;
      }
      await loadAdminPins();
      setShowPins(true);
      setStatusMsg({
        type: "ok",
        text: playerId
          ? "Generated new 6-digit PIN and updated the table below."
          : "Generated fresh 6-digit PINs for all 10 players.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function toggleAdminRole(playerId: number, nextVal: boolean) {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/admin/pins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "toggle_admin", playerId, isAdmin: nextVal }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error || "Failed to update admin role." });
        return;
      }
      setStatusMsg({ type: "ok", text: "Updated admin permissions." });
      await onRefreshGlobal();
    } finally {
      setBusy(false);
    }
  }

  function copyPinMessage(p: { playerId: number; playerName: string; pin: string }) {
    const msg = `Ladsbet 26/27 — Hi ${p.playerName.split(" ")[0]}, your private 6-digit login PIN is: ${p.pin}`;
    navigator.clipboard?.writeText(msg);
    setCopiedId(p.playerId);
    setTimeout(() => setCopiedId(null), 2000);
  }

  const currentSquad = squadsByTeam[selectedTeamName] || [];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">League Admin</h1>
          <p className="page-subtitle">
            Populate fixtures, scores, and club squads with Gemini (Web Search or Paste/Screenshot),
            plus manage locks and player PINs
          </p>
        </div>

        <div className="sub-tabs" role="tablist">
          <button
            id="admin-tab-scores"
            type="button"
            role="tab"
            aria-selected={tab === "scores"}
            className={`sub-tab ${tab === "scores" ? "active" : ""}`}
            onClick={() => {
              setTab("scores");
              setStatusMsg(null);
            }}
          >
            Scores &amp; Locks
          </button>
          <button
            id="admin-tab-newweek"
            type="button"
            role="tab"
            aria-selected={tab === "newweek"}
            className={`sub-tab ${tab === "newweek" ? "active" : ""}`}
            onClick={() => {
              setTab("newweek");
              setStatusMsg(null);
            }}
          >
            New Gameweek
          </button>
          <button
            id="admin-tab-squads"
            type="button"
            role="tab"
            aria-selected={tab === "squads"}
            className={`sub-tab ${tab === "squads" ? "active" : ""}`}
            onClick={() => {
              setTab("squads");
              setStatusMsg(null);
            }}
          >
            Squads
          </button>
          <button
            id="admin-tab-pins"
            type="button"
            role="tab"
            aria-selected={tab === "pins"}
            className={`sub-tab ${tab === "pins" ? "active" : ""}`}
            onClick={() => {
              setTab("pins");
              setStatusMsg(null);
            }}
          >
            Players &amp; PINs
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className={`status-banner ${statusMsg.type === "ok" ? "open" : "error"}`}>
          <span>{statusMsg.text}</span>
        </div>
      )}

      {/* ==================== TAB 1: SCORES & LOCKS ==================== */}
      {tab === "scores" && (
        <div className="stack">
          <div className="surface surface-padded stack" style={{ gap: 16 }}>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "flex-end",
                justifyContent: "space-between",
                gap: 14,
              }}
            >
              <div style={{ display: "flex", flexWrap: "wrap", gap: 14, alignItems: "flex-end" }}>
                <div>
                  <label htmlFor="admin-week-select" className="field-label">
                    Manage Gameweek
                  </label>
                  <select
                    id="admin-week-select"
                    className="select"
                    style={{ width: 170 }}
                    value={adminWeek}
                    onChange={(e) => setAdminWeek(Number(e.target.value))}
                  >
                    {gameweeks.map((gw) => (
                      <option key={gw.weekNumber} value={gw.weekNumber}>
                        WK{gw.weekNumber}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="admin-deadline-input" className="field-label">
                    First Kickoff Deadline
                  </label>
                  <input
                    id="admin-deadline-input"
                    type="datetime-local"
                    className="input"
                    style={{ width: 225 }}
                    value={deadlineInput}
                    onChange={(e) => setDeadlineInput(e.target.value)}
                  />
                </div>
              </div>

              {wkDetail && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={() => toggleWeekFlag("isLocked", !wkDetail.gameweek.manualLocked)}
                  >
                    {wkDetail.gameweek.isLocked ? <Unlock size={15} /> : <Lock size={15} />}
                    {wkDetail.gameweek.isLocked ? "Unlock Picks" : "Lock & Reveal Picks"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={() => toggleWeekFlag("isCompleted", !wkDetail.gameweek.isCompleted)}
                  >
                    {wkDetail.gameweek.isCompleted ? "Reopen Week" : "Mark Complete"}
                  </button>
                </div>
              )}
            </div>

            <GeminiImportPanel
              title={`Gemini Results & Scorers — WK${adminWeek}`}
              subtitle="Fetches verified scores & regular goalscorers (excluding own goals) into the editable table below. Nothing saves until you click Save."
              searchButtonLabel={`Fetch WK${adminWeek} Results (Web)`}
              pastePlaceholder="Paste BBC Sport / Sky Sports / Premier League scores & goalscorers, or press Ctrl+V to paste a screenshot..."
              busy={busy}
              meta={resultsMeta}
              onRunSearch={() => fetchResultsDraftWithGemini()}
              onRunParse={(p) => fetchResultsDraftWithGemini(p)}
            />
          </div>

          {wkDetail && (
            <div className="surface">
              <div className="surface-header">
                <div>
                  <h2 className="surface-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span>WK{adminWeek} Actual Scores &amp; Goalscorers</span>
                    {hasUnsavedAiResults && (
                      <span className="badge badge-gold">
                        <Sparkles size={11} /> Unsaved Gemini Draft
                      </span>
                    )}
                  </h2>
                  <div className="surface-caption">
                    Enter scores as <code>2-1</code>. Leave regular scorers blank for <code>0-0</code>{" "}
                    (or OG-only matches) so <code>NGS</code> awards +1 pt. Manual saves are protected
                    from automated cron overwrites.
                  </div>
                </div>
                <button
                  id="admin-save-scores-btn"
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={saveWeekAndScores}
                >
                  <Save size={15} />
                  Save WK{adminWeek} Changes
                </button>
              </div>

              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th style={{ minWidth: 185 }}>Fixture</th>
                      <th style={{ width: 92 }}>Score</th>
                      <th style={{ minWidth: 200 }}>Regular Scorers (no OG)</th>
                      <th style={{ minWidth: 130 }}>Own Goals (info)</th>
                      <th style={{ width: 175 }}>Kickoff</th>
                      <th style={{ width: 90 }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {wkDetail.fixtures.map((fx) => {
                      const ed = fixtureEdits[fx.id] || {
                        score: "",
                        scorers: "",
                        ownGoals: "",
                        status: "NS",
                        kickoff: "",
                        resultSource: "manual",
                      };
                      const updateRow = (patch: Partial<FixtureEditRow>) =>
                        setFixtureEdits((prev) => ({
                          ...prev,
                          [fx.id]: { ...ed, ...patch, isAiDraft: false },
                        }));

                      return (
                        <tr
                          key={fx.id}
                          style={ed.isAiDraft ? { background: "#fffbeb" } : undefined}
                        >
                          <td style={{ fontWeight: 600 }}>
                            <div>
                              {fx.homeTeam} vs {fx.awayTeam}
                            </div>
                            <div style={{ display: "flex", gap: 4, marginTop: 3 }}>
                              {ed.isAiDraft ? (
                                <span className="badge badge-gold" style={{ fontSize: 10 }}>
                                  AI Draft
                                </span>
                              ) : fx.manualOverride ? (
                                <span className="badge badge-neutral" style={{ fontSize: 10 }}>
                                  Manual lock
                                </span>
                              ) : fx.resultSource === "gemini" && fx.actualScore ? (
                                <span className="badge badge-blue" style={{ fontSize: 10 }}>
                                  Gemini synced
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td>
                            <input
                              type="text"
                              className="input mono"
                              placeholder="2-1"
                              value={ed.score}
                              onChange={(e) => updateRow({ score: e.target.value })}
                            />
                          </td>
                          <td>
                            <input
                              type="text"
                              className="input"
                              placeholder="e.g. Haaland, Palmer"
                              value={ed.scorers}
                              onChange={(e) => updateRow({ scorers: e.target.value })}
                            />
                          </td>
                          <td>
                            <input
                              type="text"
                              className="input"
                              placeholder="e.g. Tarkowski"
                              value={ed.ownGoals}
                              onChange={(e) => updateRow({ ownGoals: e.target.value })}
                            />
                          </td>
                          <td>
                            <input
                              type="datetime-local"
                              className="input"
                              style={{ fontSize: 12, padding: "7px 8px" }}
                              value={ed.kickoff}
                              onChange={(e) => updateRow({ kickoff: e.target.value })}
                            />
                          </td>
                          <td>
                            <select
                              className="select"
                              value={ed.status}
                              onChange={(e) => updateRow({ status: e.target.value })}
                            >
                              <option value="NS">NS</option>
                              <option value="LIVE">LIVE</option>
                              <option value="HT">HT</option>
                              <option value="FT">FT</option>
                              <option value="PST">PST</option>
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {wkDetail && !wkDetail.gameweek.isLocked && (
            <div className="surface surface-padded">
              <h3 className="surface-title" style={{ marginBottom: 6 }}>
                Unlock a Player&apos;s Submitted Card (Pre-Kickoff)
              </h3>
              <p className="surface-caption" style={{ margin: "0 0 12px" }}>
                If someone accidentally submitted early for WK{adminWeek}, unlock their card so they
                can edit and resubmit before kickoff.
              </p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {wkDetail.submissions.filter((s) => s.submitted).length === 0 ? (
                  <span className="surface-caption">No players have submitted WK{adminWeek} yet.</span>
                ) : (
                  wkDetail.submissions
                    .filter((s) => s.submitted)
                    .map((s) => (
                      <button
                        key={s.playerId}
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={busy}
                        onClick={() => unlockPlayerSubmission(s.playerId, s.playerName)}
                      >
                        <Unlock size={13} />
                        Unlock {s.playerName}
                      </button>
                    ))
                )}
              </div>
            </div>
          )}

          {wkDetail && (
            <div className="surface">
              <div className="surface-header">
                <div>
                  <h3 className="surface-title">Admin Pick Override (Enter or Fix a Player&apos;s Card)</h3>
                  <div className="surface-caption">
                    Enter late WhatsApp picks or fix a typo for any player in WK{adminWeek}.
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setOverrideOpen((v) => !v)}
                >
                  <Edit3 size={14} />
                  {overrideOpen ? "Hide Override Editor" : "Edit a Player's Picks"}
                </button>
              </div>

              {overrideOpen && (
                <div className="surface-padded stack" style={{ gap: 14 }}>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
                    <div>
                      <label htmlFor="override-player-select" className="field-label">
                        Player
                      </label>
                      <select
                        id="override-player-select"
                        className="select"
                        style={{ width: 220 }}
                        value={overridePlayerId}
                        onChange={(e) => {
                          const nextId = Number(e.target.value);
                          setOverridePlayerId(nextId);
                          setOverrideDraft(buildOverrideDraft(wkDetail, nextId));
                        }}
                      >
                        {players.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busy}
                      onClick={savePlayerOverridePicks}
                    >
                      <Save size={14} />
                      Save Player&apos;s WK{adminWeek} Picks
                    </button>
                  </div>

                  <div className="stack" style={{ gap: 8 }}>
                    {wkDetail.fixtures.map((fx) => {
                      const d = overrideDraft[fx.id] || { home: "", away: "", scorer: "" };
                      const isZeroZero = d.home === "0" && d.away === "0";
                      const homeSquad = squadsByTeam[fx.homeTeam] || [];
                      const awaySquad = squadsByTeam[fx.awayTeam] || [];
                      return (
                        <div
                          key={fx.id}
                          style={{
                            display: "grid",
                            gridTemplateColumns: "minmax(160px, 1.2fr) auto minmax(180px, 1fr)",
                            gap: 10,
                            alignItems: "center",
                          }}
                        >
                          <span style={{ fontSize: 13.5, fontWeight: 600 }}>
                            {fx.homeTeam} vs {fx.awayTeam}
                          </span>
                          <div className="score-inputs">
                            <input
                              type="text"
                              inputMode="numeric"
                              className="score-box"
                              style={{ width: 40, height: 34 }}
                              value={d.home}
                              onChange={(e) => {
                                const v = e.target.value.replace(/\D/g, "").slice(0, 2);
                                setOverrideDraft((prev) => ({
                                  ...prev,
                                  [fx.id]: {
                                    ...d,
                                    home: v,
                                    scorer: v === "0" && d.away === "0" ? "NGS" : d.scorer,
                                  },
                                }));
                              }}
                            />
                            <span className="score-sep">–</span>
                            <input
                              type="text"
                              inputMode="numeric"
                              className="score-box"
                              style={{ width: 40, height: 34 }}
                              value={d.away}
                              onChange={(e) => {
                                const v = e.target.value.replace(/\D/g, "").slice(0, 2);
                                setOverrideDraft((prev) => ({
                                  ...prev,
                                  [fx.id]: {
                                    ...d,
                                    away: v,
                                    scorer: d.home === "0" && v === "0" ? "NGS" : d.scorer,
                                  },
                                }));
                              }}
                            />
                          </div>
                          <input
                            type="text"
                            list={`override-scorers-${fx.id}`}
                            className="input"
                            placeholder="Scorer or NGS"
                            value={isZeroZero ? "NGS" : d.scorer}
                            disabled={isZeroZero}
                            onChange={(e) =>
                              setOverrideDraft((prev) => ({
                                ...prev,
                                [fx.id]: { ...d, scorer: e.target.value },
                              }))
                            }
                          />
                          <datalist id={`override-scorers-${fx.id}`}>
                            <option value="NGS" />
                            {homeSquad.map((p) => (
                              <option key={`oh-${p.id}`} value={p.name} />
                            ))}
                            {awaySquad.map((p) => (
                              <option key={`oa-${p.id}`} value={p.name} />
                            ))}
                          </datalist>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 2: NEW GAMEWEEK ==================== */}
      {tab === "newweek" && (
        <div className="surface surface-padded stack">
          <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "flex-end" }}>
            <div>
              <label htmlFor="new-wk-num" className="field-label">
                Gameweek Number
              </label>
              <input
                id="new-wk-num"
                type="number"
                min={1}
                max={38}
                className="input mono"
                style={{ width: 120 }}
                value={newWeekNum}
                onChange={(e) => setNewWeekNum(Number(e.target.value))}
              />
            </div>
            <div>
              <label htmlFor="new-wk-deadline" className="field-label">
                First Kickoff Deadline
              </label>
              <input
                id="new-wk-deadline"
                type="datetime-local"
                className="input"
                style={{ width: 230 }}
                value={newWeekDeadline}
                onChange={(e) => setNewWeekDeadline(e.target.value)}
              />
            </div>
          </div>

          <GeminiImportPanel
            title={`Populate WK${newWeekNum} Fixtures with Gemini`}
            subtitle="Searches the web (or parses pasted BBC Sport / Premier League text or a screenshot) to pre-fill the fixture form and kickoff deadline below for review."
            searchButtonLabel={`Fetch WK${newWeekNum} Fixtures (Web)`}
            pastePlaceholder="Paste the Premier League fixture list (e.g. from BBC Sport or FPL), or press Ctrl+V to paste a screenshot..."
            busy={busy}
            meta={fixturesMeta}
            onRunSearch={() => fetchFixturesDraftWithGemini()}
            onRunParse={(p) => fetchFixturesDraftWithGemini(p)}
          />

          <div style={{ borderTop: "1px solid var(--border-hairline)", paddingTop: 16 }}>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                marginBottom: 12,
              }}
            >
              <h3 className="surface-title">
                WK{newWeekNum} Fixtures Draft ({newFixtures.filter((f) => f.homeTeam && f.awayTeam).length} ready)
              </h3>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  setNewFixtures((prev) => [...prev, { homeTeam: "", awayTeam: "", kickoff: "" }])
                }
              >
                <Plus size={14} />
                Add Row
              </button>
            </div>

            <div className="stack" style={{ gap: 10 }}>
              {newFixtures.map((fx, idx) => (
                <div
                  key={idx}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "24px 1fr auto 1fr minmax(170px, 210px) auto",
                    gap: 8,
                    alignItems: "center",
                  }}
                >
                  <span className="mono" style={{ color: "var(--ink-muted)", fontSize: 12 }}>
                    {idx + 1}.
                  </span>
                  <select
                    className="select"
                    value={fx.homeTeam}
                    onChange={(e) =>
                      setNewFixtures((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, homeTeam: e.target.value } : row))
                      )
                    }
                  >
                    <option value="">Home team...</option>
                    {teams.map((t) => (
                      <option key={t.id} value={t.name}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                  <span className="vs-tag">vs</span>
                  <select
                    className="select"
                    value={fx.awayTeam}
                    onChange={(e) =>
                      setNewFixtures((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, awayTeam: e.target.value } : row))
                      )
                    }
                  >
                    <option value="">Away team...</option>
                    {teams.map((t) => (
                      <option key={t.id} value={t.name}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="datetime-local"
                    className="input"
                    style={{ fontSize: 12, padding: "7px 8px" }}
                    value={fx.kickoff}
                    aria-label={`Fixture ${idx + 1} kickoff`}
                    onChange={(e) =>
                      setNewFixtures((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, kickoff: e.target.value } : row))
                      )
                    }
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    aria-label={`Remove fixture ${idx + 1}`}
                    onClick={() => setNewFixtures((prev) => prev.filter((_, i) => i !== idx))}
                    disabled={newFixtures.length <= 1}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>

            <div style={{ marginTop: 16, display: "flex", justifyContent: "flex-end", gap: 10 }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={saveNewGameweek}
              >
                <Save size={15} />
                Save WK{newWeekNum} Gameweek
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: SQUADS & DROPDOWNS ==================== */}
      {tab === "squads" && (
        <div className="stack">
          <div className="surface surface-padded stack" style={{ gap: 14 }}>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 14,
              }}
            >
              <div>
                <h2 className="surface-title">Scorer Dropdown Squads (Gemini)</h2>
                <div className="surface-caption">
                  Refresh one club at a time with a preview diff, or run a batched refresh across all
                  20 Premier League clubs.
                  {squadsLastRefreshedAt && (
                    <> Last refreshed: {new Date(squadsLastRefreshedAt).toLocaleString("en-GB")}.</>
                  )}
                </div>
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                <select
                  className="select"
                  style={{ width: 155, fontSize: 13 }}
                  value={batchMode}
                  disabled={busy}
                  onChange={(e) => setBatchMode(e.target.value as "merge" | "replace")}
                  aria-label="Batch refresh mode"
                >
                  <option value="merge">Batch: Merge</option>
                  <option value="replace">Batch: Replace</option>
                </select>
                {batchProgress?.running ? (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => {
                      batchCancelRef.current = true;
                    }}
                  >
                    Stop Batch ({batchProgress.current}/{batchProgress.total})
                  </button>
                ) : (
                  <button
                    id="admin-refresh-squads-btn"
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={refreshAllClubsBatched}
                  >
                    <RefreshCw size={15} />
                    Refresh All 20 Clubs (Gemini)
                  </button>
                )}
              </div>
            </div>

            {batchProgress?.running && (
              <div
                style={{
                  background: "var(--bg-subtle)",
                  borderRadius: "var(--radius-sm)",
                  padding: "10px 14px",
                  fontSize: 13,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                  <strong>
                    Refreshing {batchProgress.currentTeam} ({batchProgress.current} of{" "}
                    {batchProgress.total})...
                  </strong>
                  <span className="mono">{batchProgress.succeeded} updated</span>
                </div>
                <div
                  style={{
                    height: 6,
                    background: "var(--border-hairline)",
                    borderRadius: 99,
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: `${Math.round((batchProgress.current / batchProgress.total) * 100)}%`,
                      height: "100%",
                      background: "var(--accent-pitch)",
                      transition: "width 0.25s ease",
                    }}
                  />
                </div>
              </div>
            )}

            <GeminiImportPanel
              title={`Fetch ${selectedTeamName} Squad with Gemini`}
              subtitle="Generates a preview diff (+ Added / - Removed) before changing the database."
              searchButtonLabel={`Fetch ${selectedTeamName} Squad (Web)`}
              pastePlaceholder={`Paste ${selectedTeamName}'s squad list from premierleague.com / BBC Sport / Wikipedia, or press Ctrl+V to paste a screenshot...`}
              busy={busy}
              meta={squadMeta}
              onRunSearch={() => fetchClubSquadDraft()}
              onRunParse={(p) => fetchClubSquadDraft(p)}
            />

            {squadDraft && squadDraft.teamName === selectedTeamName && (
              <div
                style={{
                  border: "1px solid var(--border-strong)",
                  borderRadius: "var(--radius-md)",
                  padding: 16,
                  background: "#ffffff",
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                  }}
                >
                  <div>
                    <h3 className="surface-title">
                      Preview: {squadDraft.teamName} ({squadDraft.players.length} players)
                    </h3>
                    <div className="surface-caption">
                      {squadDraft.diff.kept} unchanged • +{squadDraft.diff.added.length} new • -
                      {squadDraft.diff.removed.length} not in new list
                    </div>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busy}
                      onClick={() => applySquadDraft("merge")}
                    >
                      <Plus size={14} />
                      Merge (Add New, Keep Existing)
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={busy}
                      onClick={() => applySquadDraft("replace")}
                    >
                      Replace Squad (Clean Slate)
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={busy}
                      onClick={() => setSquadDraft(null)}
                    >
                      Dismiss
                    </button>
                  </div>
                </div>

                {squadDraft.diff.added.length > 0 && (
                  <div>
                    <div className="field-label">Will Add ({squadDraft.diff.added.length})</div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {squadDraft.diff.added.map((name) => (
                        <span key={name} className="badge badge-green">
                          + {name}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {squadDraft.diff.removed.length > 0 && (
                  <div>
                    <div className="field-label">
                      Only Removed if You Choose &ldquo;Replace&rdquo; ({squadDraft.diff.removed.length})
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {squadDraft.diff.removed.map((name) => (
                        <span key={name} className="badge badge-red">
                          - {name}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="grid-2">
            <div className="surface">
              <div className="surface-header">
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <Users size={16} />
                  <select
                    id="squad-club-select"
                    className="select"
                    style={{ width: 200 }}
                    value={selectedTeamName}
                    onChange={(e) => {
                      setSelectedTeamName(e.target.value);
                      setSquadDraft(null);
                      setSquadMeta(null);
                    }}
                  >
                    {teams.map((t) => (
                      <option key={t.id} value={t.name}>
                        {t.name} ({(squadsByTeam[t.name] || []).length})
                      </option>
                    ))}
                  </select>
                </div>
                <span className="surface-caption">{currentSquad.length} players in dropdown</span>
              </div>

              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Player Name</th>
                      <th>Pos</th>
                      <th style={{ width: 64 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {currentSquad.map((sp) => (
                      <tr key={sp.id}>
                        <td style={{ fontWeight: 600 }}>{sp.name}</td>
                        <td style={{ color: "var(--ink-muted)" }}>{sp.position || "—"}</td>
                        <td style={{ textAlign: "right" }}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={busy}
                            onClick={() => removeSquadPlayer(sp.id, sp.name)}
                            aria-label={`Remove ${sp.name}`}
                          >
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="surface surface-padded">
              <h3 className="surface-title" style={{ marginBottom: 8 }}>
                Add Player to {selectedTeamName}
              </h3>
              <p className="surface-caption" style={{ margin: "0 0 14px" }}>
                Use this anytime a new signing or academy debutant needs to appear in the scorer
                dropdown immediately.
              </p>
              <form onSubmit={addManualSquadPlayer} className="stack" style={{ gap: 12 }}>
                <div>
                  <label htmlFor="manual-squad-name" className="field-label">
                    Player Name (surname or full name)
                  </label>
                  <input
                    id="manual-squad-name"
                    type="text"
                    className="input"
                    placeholder="e.g. Bukayo Saka"
                    value={newSquadName}
                    onChange={(e) => setNewSquadName(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="manual-squad-pos" className="field-label">
                    Position
                  </label>
                  <select
                    id="manual-squad-pos"
                    className="select"
                    value={newSquadPos}
                    onChange={(e) => setNewSquadPos(e.target.value)}
                  >
                    <option value="Attacker">Attacker</option>
                    <option value="Midfielder">Midfielder</option>
                    <option value="Defender">Defender</option>
                    <option value="Goalkeeper">Goalkeeper</option>
                  </select>
                </div>
                <button
                  id="add-squad-player-btn"
                  type="submit"
                  className="btn btn-primary"
                  disabled={busy || !newSquadName.trim()}
                >
                  <Plus size={15} />
                  Add to {selectedTeamName}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 4: PLAYERS & PINS ==================== */}
      {tab === "pins" && (
        <div className="stack">
          <div className="surface">
            <div className="surface-header">
              <div>
                <h2 className="surface-title">Players &amp; Non-Guessable PINs</h2>
                <div className="surface-caption">
                  Admin-only view of every player&apos;s current 6-digit PIN (encrypted at rest).
                  Use Copy DM to send a lad their PIN on WhatsApp.
                </div>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <button
                  id="toggle-show-pins-btn"
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowPins((prev) => !prev)}
                >
                  {showPins ? <EyeOff size={15} /> : <Eye size={15} />}
                  {showPins ? "Hide PINs" : "Show All PINs"}
                </button>
                <button
                  id="regen-all-pins-btn"
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() => regeneratePin()}
                >
                  <KeyRound size={15} />
                  Regenerate All 10 PINs
                </button>
              </div>
            </div>

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Player</th>
                    <th>Role</th>
                    <th>6-Digit PIN</th>
                    <th style={{ textAlign: "right" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {players.map((p) => {
                    const currentPin = pinMap[p.id];
                    return (
                      <tr key={p.id}>
                        <td style={{ fontWeight: 600 }}>
                          {p.name}
                          {p.id === session.playerId && (
                            <span
                              className="badge badge-green"
                              style={{ marginLeft: 8, fontSize: 10 }}
                            >
                              You
                            </span>
                          )}
                        </td>
                        <td>
                          {p.isAdmin ? (
                            <span className="badge badge-gold">
                              <Shield size={11} /> Admin
                            </span>
                          ) : (
                            <span className="badge badge-neutral">Player</span>
                          )}
                        </td>
                        <td>
                          {currentPin ? (
                            <span
                              className="mono"
                              style={{
                                fontSize: 15,
                                fontWeight: 700,
                                letterSpacing: "0.14em",
                                color: showPins ? "var(--accent-pitch)" : "var(--ink-muted)",
                              }}
                            >
                              {showPins ? currentPin : "••••••"}
                            </span>
                          ) : (
                            <span className="surface-caption">Click New PIN to set</span>
                          )}
                        </td>
                        <td style={{ textAlign: "right" }}>
                          <div style={{ display: "inline-flex", flexWrap: "wrap", gap: 8 }}>
                            {currentPin && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() =>
                                  copyPinMessage({
                                    playerId: p.id,
                                    playerName: p.name,
                                    pin: currentPin,
                                  })
                                }
                              >
                                {copiedId === p.id ? <Check size={13} /> : <Copy size={13} />}
                                {copiedId === p.id ? "Copied" : "Copy DM"}
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busy}
                              onClick={() => regeneratePin(p.id)}
                            >
                              <KeyRound size={13} />
                              New PIN
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busy || p.id === session.playerId}
                              onClick={() => toggleAdminRole(p.id, !p.isAdmin)}
                            >
                              {p.isAdmin ? "Remove Admin" : "Make Admin"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
