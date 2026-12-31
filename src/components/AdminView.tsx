"use client";

import { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Shield,
  Trash2,
  Unlock,
  Users,
} from "lucide-react";
import type {
  GameweekDetail,
  GameweekSummary,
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

function toDatetimeLocalValue(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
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

  // Scores & Locks state
  const defaultWk =
    gameweeks.find((g) => !g.isCompleted)?.weekNumber ?? gameweeks[gameweeks.length - 1]?.weekNumber ?? 16;
  const [adminWeek, setAdminWeek] = useState<number>(defaultWk);
  const [loaded, setWkDetail] = useState<GameweekDetail | null>(null);
  const wkDetail = loaded?.gameweek.weekNumber === adminWeek ? loaded : null;
  const latest = useRef(0);
  const [deadlineInput, setDeadlineInput] = useState("");
  const [fixtureEdits, setFixtureEdits] = useState<
    Record<number, { score: string; scorers: string; status: string }>
  >({});

  // New Gameweek state
  const nextAvailableWeek = Math.min(38, (gameweeks[gameweeks.length - 1]?.weekNumber || 16) + 1);
  const [newWeekNum, setNewWeekNum] = useState<number>(nextAvailableWeek);
  const [newWeekDeadline, setNewWeekDeadline] = useState<string>("");
  const [newFixtures, setNewFixtures] = useState<Array<{ homeTeam: string; awayTeam: string }>>(
    Array.from({ length: 10 }, () => ({ homeTeam: "", awayTeam: "" })),
  );

  // Squads state
  const [selectedTeamName, setSelectedTeamName] = useState<string>(teams[0]?.name || "Arsenal");
  const [newSquadName, setNewSquadName] = useState("");
  const [newSquadPos, setNewSquadPos] = useState("Attacker");

  // PINs state
  const [pinMap, setPinMap] = useState<Record<number, string | null>>({});
  const [showPins, setShowPins] = useState(true);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  useEffect(() => {
    if (tab !== "pins") queueMicrotask(() => setPinMap({}));
  }, [tab]);

  async function loadAdminWeek(wk: number) {
    const seq = ++latest.current;
    try {
      const res = await fetch(`/api/gameweeks/${wk}`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as GameweekDetail;
      if (seq !== latest.current) return;
      setWkDetail(data);
      setDeadlineInput(toDatetimeLocalValue(data.gameweek.deadlineAt));
      const edits: Record<number, { score: string; scorers: string; status: string }> = {};
      for (const fx of data.fixtures) {
        edits[fx.id] = {
          score: fx.actualScore || "",
          scorers: fx.actualScorers.join(", "),
          status: fx.status || "NS",
        };
      }
      setFixtureEdits(edits);
    } catch {
      if (seq === latest.current) {
        setWkDetail(null);
        setStatusMsg({ type: "error", text: "Could not load week. Retry by selecting it again." });
      }
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => loadAdminWeek(adminWeek), 0);
    return () => {
      clearTimeout(timer);
    };
  }, [adminWeek]);

  async function saveWeekAndScores() {
    if (!wkDetail) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const fixturesPayload = wkDetail.fixtures
        .filter((f) => {
          const e = fixtureEdits[f.id];
          return (
            e &&
            (e.score !== f.actualScore || e.scorers !== f.actualScorers.join(", ") || e.status !== f.status)
          );
        })
        .map((fx) => {
          const ed = fixtureEdits[fx.id];
          return {
            id: fx.id,
            actualScore: ed?.score.trim() || "",
            actualScorers: (ed?.scorers || "")
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
            status: ed?.score.trim() ? (ed.status === "NS" ? "FT" : ed.status) : "NS",
          };
        });

      const res = await fetch(`/api/gameweeks/${adminWeek}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision: wkDetail.gameweek.revision,
          deadlineAt:
            deadlineInput && deadlineInput !== toDatetimeLocalValue(wkDetail.gameweek.deadlineAt)
              ? new Date(deadlineInput).toISOString()
              : undefined,
          fixtures: fixturesPayload,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error || "Failed to save." });
        return;
      }
      setStatusMsg({ type: "ok", text: `Saved WK${adminWeek} deadline and match scores.` });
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
        body: JSON.stringify({ [field]: value, revision: wkDetail?.gameweek.revision }),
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
    } catch {
      setStatusMsg({ type: "error", text: "Request failed. Reload and check the latest state." });
    } finally {
      setBusy(false);
    }
  }

  async function syncScoresFromApi() {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/admin/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ weekNumber: adminWeek }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error || "API sync failed." });
        return;
      }
      setStatusMsg({
        type: "ok",
        text: `Synced WK${adminWeek} from API-Football (${data.updatedCount} matches updated).`,
      });
      await loadAdminWeek(adminWeek);
      await onRefreshGlobal();
    } catch {
      setStatusMsg({ type: "error", text: "Network error during API sync." });
    } finally {
      setBusy(false);
    }
  }

  async function unlockPlayerSubmission(playerId: number, playerName: string) {
    if (!window.confirm("Withdraw this card? It must be resubmitted before kickoff to count.")) return;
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
    } catch {
      setStatusMsg({ type: "error", text: "Request failed. Reload and check the latest state." });
    } finally {
      setBusy(false);
    }
  }

  async function createNewGameweek(importFromApi: boolean) {
    setBusy(true);
    setStatusMsg(null);
    try {
      const payload: Record<string, unknown> = {
        weekNumber: newWeekNum,
        deadlineAt: newWeekDeadline ? new Date(newWeekDeadline).toISOString() : null,
        importFromApi,
      };
      if (!importFromApi) {
        const filled = newFixtures.filter((f) => f.homeTeam && f.awayTeam);
        if (filled.length !== 10 || !newWeekDeadline) {
          setStatusMsg({ type: "error", text: "Enter ten fixtures and a deadline or import from the API." });
          setBusy(false);
          return;
        }
        payload.fixtures = filled;
      }
      const res = await fetch("/api/gameweeks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error || "Could not create gameweek." });
        return;
      }
      setStatusMsg({
        type: "ok",
        text: `Gameweek ${data.weekNumber} created with ${data.count} fixtures.`,
      });
      await onRefreshGlobal();
      setNewWeekNum(Math.min(38, data.weekNumber + 1));
      setNewFixtures(Array.from({ length: 10 }, () => ({ homeTeam: "", awayTeam: "" })));
      setNewWeekDeadline("");
      setAdminWeek(data.weekNumber);
      setTab("scores");
    } catch {
      setStatusMsg({ type: "error", text: "Request failed. Reload and check the latest state." });
    } finally {
      setBusy(false);
    }
  }

  async function refreshSquadsFromApi() {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/admin/squads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "refresh_api" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error || "Squad refresh failed." });
        return;
      }
      setStatusMsg({
        type: "ok",
        text: `Refreshed ${data.result.teamsUpdated} club squads (${data.result.playersUpserted} players loaded).`,
      });
      await onRefreshGlobal();
    } catch {
      setStatusMsg({ type: "error", text: "Request failed. Reload and check the latest state." });
    } finally {
      setBusy(false);
    }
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
    } catch {
      setStatusMsg({ type: "error", text: "Request failed. Reload and check the latest state." });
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
    } catch {
      setStatusMsg({ type: "error", text: "Request failed. Reload and check the latest state." });
    } finally {
      setBusy(false);
    }
  }

  async function regeneratePin(playerId: number) {
    if (!window.confirm("Reset this player's PIN and sign them out?")) return;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/pins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "regenerate_one", playerId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error();
      setPinMap({ [playerId]: data.pin });
      setCopiedId(null);
      setShowPins(true);
      setStatusMsg({
        type: "ok",
        text: "Share this replacement now. Leaving this tab hides it permanently.",
      });
    } catch {
      setStatusMsg({ type: "error", text: "Reset failed. Check the account before retrying." });
    } finally {
      setBusy(false);
    }
  }

  async function toggleAdminRole(playerId: number, nextVal: boolean) {
    if (!window.confirm("Change this role and invalidate existing sessions?")) return;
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
    } catch {
      setStatusMsg({ type: "error", text: "Request failed. Reload and check the latest state." });
    } finally {
      setBusy(false);
    }
  }

  async function copyPinMessage(p: { playerId: number; playerName: string; pin: string }) {
    const msg = `Ladsbet 26/27 — Hi ${p.playerName.split(" ")[0]}, your private 6-digit login PIN is: ${p.pin}`;
    try {
      await navigator.clipboard.writeText(msg);
    } catch {
      setStatusMsg({ type: "error", text: "Copy failed. Select the replacement PIN manually." });
      return;
    }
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
            Manage fixtures, sync live scores, refresh club squads, and distribute 6-digit PINs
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
          <div className="surface surface-padded">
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
                    disabled={!wkDetail || wkDetail.gameweek.isLocked}
                    value={deadlineInput}
                    onChange={(e) => setDeadlineInput(e.target.value)}
                  />
                </div>
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <button
                  id="admin-sync-api-btn"
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={syncScoresFromApi}
                >
                  <RefreshCw size={15} />
                  Sync Scores (API-Football)
                </button>
                {wkDetail && (
                  <>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={busy || wkDetail.gameweek.isLocked}
                      onClick={() => toggleWeekFlag("isLocked", true)}
                    >
                      {wkDetail.gameweek.isLocked ? <Unlock size={15} /> : <Lock size={15} />}
                      {wkDetail.gameweek.isLocked ? "Picks revealed" : "Lock & Reveal Picks"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={busy}
                      onClick={() => toggleWeekFlag("isCompleted", !wkDetail.gameweek.isCompleted)}
                    >
                      {wkDetail.gameweek.isCompleted ? "Reopen Week" : "Mark Complete"}
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          {wkDetail && (
            <div className="surface">
              <div className="surface-header">
                <div>
                  <h2 className="surface-title">WK{adminWeek} Actual Scores &amp; Goalscorers</h2>
                  <div className="surface-caption">
                    Enter scores as <code>2-1</code> and comma-separated regular goalscorers (leave scorers
                    blank for <code>0-0</code> so <code>NGS</code> awards +1 pt = 6 pts).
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
                      <th>Fixture</th>
                      <th style={{ width: 110 }}>Score</th>
                      <th>Goalscorers (comma-separated, no OG)</th>
                      <th style={{ width: 105 }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {wkDetail.fixtures.map((fx) => {
                      const ed = fixtureEdits[fx.id] || { score: "", scorers: "", status: "NS" };
                      return (
                        <tr key={fx.id}>
                          <td style={{ fontWeight: 600 }}>
                            {fx.homeTeam} vs {fx.awayTeam}
                          </td>
                          <td>
                            <input
                              type="text"
                              className="input mono"
                              placeholder="e.g. 2-1"
                              aria-label={fx.homeTeam + " v " + fx.awayTeam + " score"}
                              value={ed.score}
                              onChange={(e) =>
                                setFixtureEdits((prev) => ({
                                  ...prev,
                                  [fx.id]: { ...ed, score: e.target.value },
                                }))
                              }
                            />
                          </td>
                          <td>
                            <input
                              type="text"
                              className="input"
                              placeholder="e.g. Haaland, Palmer"
                              aria-label={fx.homeTeam + " v " + fx.awayTeam + " scorers"}
                              value={ed.scorers}
                              onChange={(e) =>
                                setFixtureEdits((prev) => ({
                                  ...prev,
                                  [fx.id]: { ...ed, scorers: e.target.value },
                                }))
                              }
                            />
                          </td>
                          <td>
                            <select
                              className="select"
                              aria-label={fx.homeTeam + " v " + fx.awayTeam + " status"}
                              value={ed.status}
                              onChange={(e) =>
                                setFixtureEdits((prev) => ({
                                  ...prev,
                                  [fx.id]: { ...ed, status: e.target.value },
                                }))
                              }
                            >
                              <option value="NS">NS</option>
                              <option value="LIVE">LIVE</option>
                              <option value="FT">FT</option>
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
                Unlock a Player&apos;s Submitted Card (Override)
              </h3>
              <p className="surface-caption" style={{ margin: "0 0 12px" }}>
                If someone accidentally submitted early for WK{adminWeek}, unlock their card so they can edit
                and resubmit before kickoff. A withdrawn card scores nothing until resubmitted.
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
                First Kickoff Deadline (optional if importing)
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
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => createNewGameweek(true)}
            >
              <RefreshCw size={15} />
              Import WK{newWeekNum} from API-Football
            </button>
          </div>

          <div style={{ borderTop: "1px solid var(--border-hairline)", paddingTop: 16 }}>
            <h3 className="surface-title" style={{ marginBottom: 12 }}>
              Or Enter WK{newWeekNum} Fixtures Manually
            </h3>
            <div className="stack" style={{ gap: 10 }}>
              {newFixtures.map((fx, idx) => (
                <div
                  key={idx}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "28px 1fr auto 1fr",
                    gap: 10,
                    alignItems: "center",
                  }}
                >
                  <span className="mono" style={{ color: "var(--ink-muted)", fontSize: 12 }}>
                    {idx + 1}.
                  </span>
                  <select
                    className="select"
                    aria-label={"Match " + (idx + 1) + " homeTeam"}
                    value={fx.homeTeam}
                    onChange={(e) =>
                      setNewFixtures((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, homeTeam: e.target.value } : row)),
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
                    aria-label={"Match " + (idx + 1) + " awayTeam"}
                    value={fx.awayTeam}
                    onChange={(e) =>
                      setNewFixtures((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, awayTeam: e.target.value } : row)),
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
                </div>
              ))}
            </div>
            <div style={{ marginTop: 16, display: "flex", justifyContent: "flex-end" }}>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => createNewGameweek(false)}
              >
                <Plus size={15} />
                Create WK{newWeekNum} Manually
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: SQUADS & DROPDOWNS ==================== */}
      {tab === "squads" && (
        <div className="stack">
          <div className="surface surface-padded">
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
                <h2 className="surface-title">Scorer Dropdown Squads</h2>
                <div className="surface-caption">
                  Pull fresh 2026/27 Premier League squads from API-Football (e.g. after transfer windows) or
                  add/remove players manually below.
                  {squadsLastRefreshedAt && (
                    <> Last refreshed: {new Date(squadsLastRefreshedAt).toLocaleString("en-GB")}.</>
                  )}
                </div>
              </div>
              <button
                id="admin-refresh-squads-btn"
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={refreshSquadsFromApi}
              >
                <RefreshCw size={15} />
                Refresh All Squads (API-Football)
              </button>
            </div>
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
                    onChange={(e) => setSelectedTeamName(e.target.value)}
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
                Use this anytime a new signing or academy debutant needs to appear in the scorer dropdown
                immediately.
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
                    placeholder="e.g. Saka or Bukayo Saka"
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
                <h2 className="surface-title">Players &amp; PIN resets</h2>
                <div className="surface-caption">
                  Existing PINs are private. Only a newly issued replacement is shown once. Use Copy DM to
                  send a lad their PIN on WhatsApp.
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
                            <span className="badge badge-green" style={{ marginLeft: 8, fontSize: 10 }}>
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
                            <span className="surface-caption">Private</span>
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
                              disabled={busy || p.id === session.playerId}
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
