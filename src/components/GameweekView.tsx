"use client";

import { useEffect, useMemo, useState, useRef, useCallback } from "react";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  EyeOff,
  Lock,
  Send,
  Trophy,
  Users,
} from "lucide-react";
import type {
  GameweekDetail,
  GameweekSummary,
  SessionUser,
  SquadPlayerItem,
  TeamItem,
} from "@/components/types";

interface GameweekViewProps {
  drafts: Map<number, Record<number, DraftPick>>;
  session: SessionUser;
  gameweeks: GameweekSummary[];
  selectedWeek: number;
  onSelectWeek: (week: number) => void;
  teams: TeamItem[];
  squadsByTeam: Record<string, SquadPlayerItem[]>;
  onDataChanged: () => void;
}

export interface DraftPick {
  home: string;
  away: string;
  scorer: string;
}

function formatDeadline(iso: string | null): string {
  if (!iso) return "No deadline set";
  const d = new Date(iso);
  return d.toLocaleString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getPtsClass(pts: number): string {
  if (pts >= 6) return "pts-pill pts-6";
  if (pts === 5) return "pts-pill pts-5";
  if (pts === 3) return "pts-pill pts-3";
  if (pts === 2) return "pts-pill pts-2";
  if (pts === 1) return "pts-pill pts-1";
  return "pts-pill pts-0";
}

export function GameweekView({
  drafts,
  session,
  gameweeks,
  selectedWeek,
  onSelectWeek,
  teams,
  squadsByTeam,
  onDataChanged,
}: GameweekViewProps) {
  const [detail, setDetail] = useState<GameweekDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<number, DraftPick>>({});
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [lockedTab, setLockedTab] = useState<"overview" | "matrix">("overview");
  const [countdownText, setCountdownText] = useState<string>("");

  const teamColorMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const t of teams) map[t.name] = t.color;
    return map;
  }, [teams]);

  const requestId = useRef(0);
  const loadWeek = useCallback(
    async (wk: number, quiet = false) => {
      const id = ++requestId.current;
      if (!quiet) setLoading(true);
      setError(null);

      try {
        const res = await fetch(`/api/gameweeks/${wk}`, { cache: "no-store" });
        if (res.status === 401) {
          location.reload();
          return;
        }
        const data = await res.json();
        if (id !== requestId.current) return;
        if (!res.ok || data.gameweek?.weekNumber !== wk) {
          setError(data.error || "Failed to load gameweek.");
          return;
        }
        const typed = data as GameweekDetail;
        setDetail(typed);

        // Initialize draft from existing myPredictions
        const nextDraft: Record<number, DraftPick> = {};
        for (const fx of typed.fixtures) {
          const existing = typed.myPredictions[fx.id];
          if (existing && existing.predictedScore) {
            const [h = "", a = ""] = existing.predictedScore.split("-");
            nextDraft[fx.id] = {
              home: h,
              away: a,
              scorer: existing.predictedScorer || (h === "0" && a === "0" ? "NGS" : ""),
            };
          } else {
            nextDraft[fx.id] = { home: "", away: "", scorer: "" };
          }
        }
        if (typed.mySubmitted || typed.gameweek.isLocked) {
          drafts.delete(wk);
          setConfirmOpen(false);
        }
        setDraft(drafts.get(wk) ?? nextDraft);
      } catch {
        if (id === requestId.current) setError("Could not reach server.");
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [drafts],
  );

  useEffect(() => {
    const start = setTimeout(() => loadWeek(selectedWeek), 0);
    const refresh = () => {
      if (!document.hidden) loadWeek(selectedWeek, true);
    };
    const timer = setInterval(refresh, 60000);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(start);
      clearInterval(timer);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [selectedWeek, loadWeek]);

  // Live countdown to deadline
  useEffect(() => {
    const deadline = detail?.gameweek.deadlineAt;
    if (!deadline || detail?.gameweek.isLocked) {
      queueMicrotask(() => setCountdownText(""));
      return;
    }
    const tick = () => {
      const diff = new Date(deadline).getTime() - Date.now();
      if (diff <= 0) {
        setCountdownText("Deadline passed");
        loadWeek(selectedWeek, true);
        return;
      }
      const days = Math.floor(diff / 86400000);
      const hrs = Math.floor((diff % 86400000) / 3600000);
      const mins = Math.floor((diff % 3600000) / 60000);
      if (days > 0) {
        setCountdownText(`${days}d ${hrs}h ${mins}m left`);
      } else {
        setCountdownText(`${hrs}h ${mins}m left`);
      }
    };
    const start = setTimeout(tick, 0);
    const id = setInterval(tick, 30000);
    return () => {
      clearTimeout(start);
      clearInterval(id);
    };
  }, [detail?.gameweek.deadlineAt, detail?.gameweek.isLocked, loadWeek, selectedWeek]);

  function updateScore(fixtureId: number, side: "home" | "away", rawVal: string) {
    const clean = rawVal
      .replace(/\D/g, "")
      .slice(0, 2)
      .replace(/^0(?=\d)/, "");
    setDraft((prev) => {
      const curr = prev[fixtureId] || { home: "", away: "", scorer: "" };
      const next = { ...curr, [side]: clean };
      if (next.home === "0" && next.away === "0") {
        next.scorer = "NGS";
      } else if (curr.scorer === "NGS" && (next.home !== "0" || next.away !== "0")) {
        next.scorer = "";
      }
      return { ...prev, [fixtureId]: next };
    });
  }

  function updateScorer(fixtureId: number, scorer: string) {
    setDraft((prev) => ({
      ...prev,
      [fixtureId]: { ...(prev[fixtureId] || { home: "", away: "", scorer: "" }), scorer },
    }));
  }

  useEffect(() => {
    if (detail && !detail.gameweek.isLocked && !detail.mySubmitted && Object.keys(draft).length)
      drafts.set(selectedWeek, draft);
  }, [draft, detail, drafts, selectedWeek]);
  const allPicksComplete = useMemo(() => {
    if (!detail) return false;
    return detail.fixtures.every((fx) => {
      const d = draft[fx.id];
      if (!d || d.home === "" || d.away === "" || +d.home > 15 || +d.away > 15) return false;
      if (d.home === "0" && d.away === "0") return true;
      return d.scorer.trim().length > 0;
    });
  }, [detail, draft]);

  const completedCount = useMemo(() => {
    if (!detail) return 0;
    return detail.fixtures.filter((fx) => {
      const d = draft[fx.id];
      if (!d || d.home === "" || d.away === "" || +d.home > 15 || +d.away > 15) return false;
      if (d.home === "0" && d.away === "0") return true;
      return d.scorer.trim().length > 0;
    }).length;
  }, [detail, draft]);

  async function handleConfirmSubmit() {
    if (!detail) return;
    setSaving(true);
    setError(null);
    try {
      const picks = detail.fixtures.map((fx) => {
        const d = draft[fx.id];
        const score = `${Number(d.home)}-${Number(d.away)}`;
        const scorer = d.home === "0" && d.away === "0" ? "NGS" : d.scorer;
        return {
          fixtureId: fx.id,
          predictedScore: score,
          predictedScorer: scorer,
        };
      });

      const res = await fetch(`/api/gameweeks/${detail.gameweek.weekNumber}/predictions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ picks }),
      });
      if (res.status === 401) {
        location.reload();
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not submit predictions.");
        setConfirmOpen(false);
        return;
      }
      setConfirmOpen(false);
      drafts.delete(selectedWeek);
      setSaveMessage("Predictions submitted and locked for Gameweek " + detail.gameweek.weekNumber + ".");
      await loadWeek(detail.gameweek.weekNumber);
      onDataChanged();
    } catch {
      setError("Network error while submitting predictions.");
    } finally {
      setSaving(false);
    }
  }

  const weekNumbers = gameweeks.map((g) => g.weekNumber);
  const currentIdx = weekNumbers.indexOf(selectedWeek);
  const prevWeek = currentIdx > 0 ? weekNumbers[currentIdx - 1] : null;
  const nextWeek =
    currentIdx >= 0 && currentIdx < weekNumbers.length - 1 ? weekNumbers[currentIdx + 1] : null;

  const submittedCount = detail ? detail.submissions.filter((s) => s.submitted).length : 0;
  const totalPlayers = detail ? detail.submissions.length : 10;

  const myWeeklyTotal = useMemo(() => {
    if (!detail) return 0;
    return Object.values(detail.myPredictions).reduce((sum, cell) => sum + (cell.breakdown?.points || 0), 0);
  }, [detail]);

  const weeklyWinners = useMemo(() => {
    if (!detail || !detail.gameweek.isLocked || detail.standings.length === 0) return [];
    const top = detail.standings[0].points;
    if (top <= 0) return [];
    return detail.standings.filter((s) => s.points === top);
  }, [detail]);

  return (
    <div>
      {!gameweeks.some((w) => !w.isLocked) && (
        <p role="status">
          No gameweeks open. {session.isAdmin && "Check results and import the next round in Admin."}
        </p>
      )}
      {selectedWeek <= 14 && (
        <p>
          Official spreadsheet points are preserved. Scorer highlights are calculated separately and may
          differ from manual awards.
        </p>
      )}
      {/* Header & Gameweek Switcher */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Gameweek {selectedWeek}</h1>
          <p className="page-subtitle">
            {detail?.gameweek.isLocked
              ? detail.gameweek.isCompleted
                ? "Final results & points breakdown"
                : "Locked — picks revealed, live/final scoring active"
              : "Submit your 10 scores & anytime goalscorers before first kickoff"}
          </p>
        </div>

        <div className="wk-controls">
          <button
            id="prev-week-btn"
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={prevWeek === null}
            onClick={() => prevWeek !== null && onSelectWeek(prevWeek)}
            aria-label="Previous gameweek"
          >
            <ChevronLeft size={16} />
          </button>

          <select
            id="week-selector"
            className="wk-select"
            value={selectedWeek}
            onChange={(e) => onSelectWeek(Number(e.target.value))}
          >
            {gameweeks.map((gw) => (
              <option key={gw.weekNumber} value={gw.weekNumber}>
                WK{gw.weekNumber} {gw.isCompleted ? "• Final" : gw.isLocked ? "• Live/Locked" : "• Open"}
              </option>
            ))}
          </select>

          <button
            id="next-week-btn"
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={nextWeek === null}
            onClick={() => nextWeek !== null && onSelectWeek(nextWeek)}
            aria-label="Next gameweek"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      {error && (
        <div className="status-banner error">
          <span role="alert">{error}</span>
        </div>
      )}

      {saveMessage && (
        <div className="status-banner open">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontWeight: 600 }}>
            <CheckCircle2 size={16} />
            {saveMessage}
          </span>
        </div>
      )}

      {!loading && !detail ? (
        <button onClick={() => loadWeek(selectedWeek)}>Retry</button>
      ) : loading || !detail ? (
        <div className="surface surface-padded" style={{ color: "var(--ink-muted)" }}>
          Loading Gameweek {selectedWeek}...
        </div>
      ) : !detail.gameweek.isLocked ? (
        /* ================= OPEN GAMEWEEK VIEW (PICKS HIDDEN) ================= */
        <div className="stack">
          <div className="status-banner open">
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <Clock size={17} />
              <strong>Open for predictions</strong>
              <span>•</span>
              <span>Deadline: {formatDeadline(detail.gameweek.deadlineAt)}</span>
              {countdownText && <span className="badge badge-green">{countdownText}</span>}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <EyeOff size={15} />
              <span>
                Other players&apos; picks stay hidden until kickoff ({submittedCount}/{totalPlayers}{" "}
                submitted)
              </span>
            </div>
          </div>

          <div className="surface">
            <div className="surface-header">
              <div>
                <h2 className="surface-title">
                  {detail.mySubmitted
                    ? `Your Locked Picks — ${session.playerName}`
                    : `Enter Your Picks — ${session.playerName}`}
                </h2>
                <div className="surface-caption">
                  {detail.mySubmitted
                    ? "Submitted and locked. Everyone's picks unlock automatically at first kickoff."
                    : "Tip: Predicting 0-0 auto-selects NGS (No Goal Scorer) for a 6-point haul if it finishes 0-0."}
                </div>
              </div>
              {detail.mySubmitted ? (
                <span className="badge badge-green">
                  <Lock size={12} /> Submitted &amp; Locked
                </span>
              ) : (
                <span className="badge badge-neutral">
                  {completedCount} / {detail.fixtures.length} complete
                </span>
              )}
            </div>

            <div className="fixture-list">
              {detail.fixtures.map((fx, idx) => {
                const pick = draft[fx.id] || { home: "", away: "", scorer: "" };
                const homeSquad = squadsByTeam[fx.homeTeam] || [];
                const awaySquad = squadsByTeam[fx.awayTeam] || [];
                const isZeroZero = pick.home === "0" && pick.away === "0";
                const lockedForUser = detail.mySubmitted;

                return (
                  <div key={fx.id} className="fixture-row">
                    {/* Teams */}
                    <div className="matchup">
                      <span className="mono" style={{ fontSize: 12, color: "var(--ink-muted)", width: 18 }}>
                        {idx + 1}.
                      </span>
                      <div className="matchup-teams">
                        <span className="team-label">
                          <span
                            className="team-dot"
                            style={{ background: teamColorMap[fx.homeTeam] || "#444" }}
                          />
                          {fx.homeTeam}
                        </span>
                        <span className="vs-tag">vs</span>
                        <span className="team-label">
                          <span
                            className="team-dot"
                            style={{ background: teamColorMap[fx.awayTeam] || "#444" }}
                          />
                          {fx.awayTeam}
                        </span>
                      </div>
                    </div>

                    {/* Score Inputs */}
                    <div className="score-inputs">
                      <input
                        id={`score-home-${fx.id}`}
                        type="text"
                        inputMode="numeric"
                        aria-label={`${fx.homeTeam} score`}
                        placeholder="0"
                        className="score-box"
                        value={pick.home}
                        disabled={lockedForUser}
                        onChange={(e) => updateScore(fx.id, "home", e.target.value)}
                      />
                      <span className="score-sep">–</span>
                      <input
                        id={`score-away-${fx.id}`}
                        type="text"
                        inputMode="numeric"
                        aria-label={`${fx.awayTeam} score`}
                        placeholder="0"
                        className="score-box"
                        value={pick.away}
                        disabled={lockedForUser}
                        onChange={(e) => updateScore(fx.id, "away", e.target.value)}
                      />
                    </div>

                    {/* Scorer Dropdown */}
                    <div>
                      <select
                        id={`scorer-${fx.id}`}
                        aria-label={`Anytime goalscorer for ${fx.homeTeam} vs ${fx.awayTeam}`}
                        className="select"
                        value={isZeroZero ? "NGS" : pick.scorer}
                        disabled={lockedForUser || isZeroZero}
                        onChange={(e) => updateScorer(fx.id, e.target.value)}
                      >
                        <option value="">Select anytime scorer...</option>
                        <option value="NGS">NGS — No Goal Scorer (0-0 = 6 pts)</option>
                        <optgroup label={`${fx.homeTeam} Squad`}>
                          {homeSquad.map((p) => (
                            <option key={`h-${p.id}`} value={p.name}>
                              {p.name}
                              {p.position ? ` (${p.position[0]})` : ""}
                            </option>
                          ))}
                        </optgroup>
                        <optgroup label={`${fx.awayTeam} Squad`}>
                          {awaySquad.map((p) => (
                            <option key={`a-${p.id}`} value={p.name}>
                              {p.name}
                              {p.position ? ` (${p.position[0]})` : ""}
                            </option>
                          ))}
                        </optgroup>
                        {/* Preserve any previously saved custom/legacy scorer not in current squad */}
                        {pick.scorer &&
                          pick.scorer !== "NGS" &&
                          !homeSquad.some((p) => p.name === pick.scorer) &&
                          !awaySquad.some((p) => p.name === pick.scorer) && (
                            <option value={pick.scorer}>{pick.scorer}</option>
                          )}
                      </select>
                    </div>

                    {/* Row readiness indicator */}
                    <div style={{ textAlign: "right" }}>
                      {pick.home !== "" &&
                      pick.away !== "" &&
                      +pick.home <= 15 &&
                      +pick.away <= 15 &&
                      (isZeroZero || pick.scorer.trim().length > 0) ? (
                        <span className="badge badge-green">Ready</span>
                      ) : (
                        <span className="badge badge-neutral">Pending</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {!detail.mySubmitted && (
              <div
                style={{
                  padding: "16px 20px",
                  borderTop: "1px solid var(--border-hairline)",
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  background: "#fafbf9",
                  borderRadius: "0 0 var(--radius-lg) var(--radius-lg)",
                }}
              >
                <span style={{ fontSize: 13, color: "var(--ink-secondary)" }}>
                  Predictions cannot be changed once submitted.
                </span>
                <button
                  id="submit-predictions-btn"
                  type="button"
                  className="btn btn-primary"
                  disabled={!allPicksComplete || saving}
                  onClick={() => setConfirmOpen(true)}
                >
                  <Send size={15} />
                  Submit &amp; Lock Picks
                </button>
              </div>
            )}
          </div>

          {/* Who has submitted (picks stay hidden) */}
          <div className="surface">
            <div className="surface-header">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Users size={16} />
                <h2 className="surface-title">Submission Status</h2>
              </div>
              <span className="surface-caption">
                {submittedCount} of {totalPlayers} lads locked in
              </span>
            </div>
            <div className="sub-tracker">
              {detail.submissions.map((s) => (
                <span key={s.playerId} className={`sub-chip ${s.submitted ? "done" : ""}`}>
                  {s.submitted ? <CheckCircle2 size={13} /> : <Clock size={13} />}
                  {s.playerName}
                </span>
              ))}
            </div>
          </div>
        </div>
      ) : (
        /* ================= LOCKED / COMPLETED GAMEWEEK VIEW ================= */
        <div className="stack">
          <div className={`status-banner ${detail.gameweek.isCompleted ? "completed" : "locked"}`}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              {detail.gameweek.isCompleted ? <Trophy size={17} /> : <Lock size={17} />}
              <strong>
                {detail.gameweek.isCompleted
                  ? `Gameweek ${detail.gameweek.weekNumber} Complete`
                  : `Gameweek ${detail.gameweek.weekNumber} Locked — Picks Revealed`}
              </strong>
              {weeklyWinners.length > 0 && (
                <span className="badge badge-gold">
                  {detail.gameweek.isCompleted ? "Winner: " : "Leading: "}
                  {weeklyWinners.map((w) => w.playerName).join(" & ")} ({weeklyWinners[0].points} pts)
                </span>
              )}
            </div>
            <div className="sub-tabs" role="tablist">
              <button
                id="tab-wk-overview"
                type="button"
                role="tab"
                aria-selected={lockedTab === "overview"}
                className={`sub-tab ${lockedTab === "overview" ? "active" : ""}`}
                onClick={() => setLockedTab("overview")}
              >
                Results &amp; Table
              </button>
              <button
                id="tab-wk-matrix"
                type="button"
                role="tab"
                aria-selected={lockedTab === "matrix"}
                className={`sub-tab ${lockedTab === "matrix" ? "active" : ""}`}
                onClick={() => setLockedTab("matrix")}
              >
                All 10 Players&apos; Picks
              </button>
            </div>
          </div>

          {lockedTab === "overview" ? (
            <div className="grid-2">
              {/* Match Results + Your Picks */}
              <div className="surface">
                <div className="surface-header">
                  <div>
                    <h2 className="surface-title">Match Results &amp; Your Picks</h2>
                    <div className="surface-caption">
                      {session.playerName}: <strong>{myWeeklyTotal} pts</strong> this week
                    </div>
                  </div>
                  {detail.gameweek.lastSyncedAt && (
                    <span className="surface-caption">
                      Synced{" "}
                      {new Date(detail.gameweek.lastSyncedAt).toLocaleTimeString("en-GB", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  )}
                </div>

                <div className="fixture-list">
                  {detail.fixtures.map((fx) => {
                    const myCell = detail.myPredictions[fx.id];
                    const bd = myCell?.breakdown;
                    return (
                      <div
                        key={fx.id}
                        style={{
                          display: "grid",
                          gridTemplateColumns: "minmax(0, 1.4fr) auto auto",
                          gap: 14,
                          alignItems: "center",
                          padding: "13px 20px",
                          borderBottom: "1px solid var(--border-hairline)",
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div className="matchup-teams">
                            <span className="team-label">
                              <span
                                className="team-dot"
                                style={{ background: teamColorMap[fx.homeTeam] || "#444" }}
                              />
                              {fx.homeTeam}
                            </span>
                            <span className="actual-score-chip">{fx.actualScore || "vs"}</span>
                            <span className="team-label">
                              <span
                                className="team-dot"
                                style={{ background: teamColorMap[fx.awayTeam] || "#444" }}
                              />
                              {fx.awayTeam}
                            </span>
                            {fx.status && fx.status !== "FT" && fx.status !== "NS" && (
                              <span className="badge badge-red">{fx.status}</span>
                            )}
                          </div>
                          <div className="actual-inline">
                            {fx.actualScore ? (
                              fx.actualScorers.length > 0 ? (
                                <span>Scorers: {fx.actualScorers.join(", ")}</span>
                              ) : (
                                <span>No regular goalscorers (NGS hits)</span>
                              )
                            ) : (
                              <span>Match pending</span>
                            )}
                          </div>
                        </div>

                        <div style={{ textAlign: "right", fontSize: 13 }}>
                          <div className="mono" style={{ fontWeight: 700 }}>
                            {myCell?.predictedScore || "—"}
                          </div>
                          <div
                            style={{
                              fontSize: 12,
                              color: bd?.scorerHit ? "var(--accent-pitch)" : "var(--ink-muted)",
                              fontWeight: bd?.scorerHit ? 700 : 500,
                            }}
                          >
                            {myCell?.predictedScorer || "—"}
                          </div>
                        </div>

                        <div>
                          {bd ? (
                            <span className={getPtsClass(bd.points)}>+{bd.points}</span>
                          ) : (
                            <span className="pts-pill pts-0">—</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Weekly Leaderboard */}
              <div className="surface">
                <div className="surface-header">
                  <h2 className="surface-title">WK{detail.gameweek.weekNumber} Standings</h2>
                  <span className="surface-caption">Points</span>
                </div>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th style={{ width: 38 }}>#</th>
                        <th>Player</th>
                        <th className="num" title="Exact scores">
                          EX
                        </th>
                        <th className="num" title="Goalscorers hit">
                          SC
                        </th>
                        <th className="num">Pts</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.standings.map((row) => (
                        <tr key={row.playerId} className={row.playerId === session.playerId ? "row-me" : ""}>
                          <td className="mono" style={{ fontWeight: 700 }}>
                            {row.rank === 1 && row.points > 0 ? (
                              <span style={{ color: "var(--accent-gold)" }}>1</span>
                            ) : (
                              row.rank
                            )}
                          </td>
                          <td style={{ fontWeight: 600 }}>
                            {row.playerName}
                            {row.playerId === session.playerId && (
                              <span className="badge badge-green" style={{ marginLeft: 7, fontSize: 10 }}>
                                You
                              </span>
                            )}
                          </td>
                          <td className="num" style={{ color: "var(--ink-secondary)" }}>
                            {row.exactCount}
                          </td>
                          <td className="num" style={{ color: "var(--ink-secondary)" }}>
                            {row.scorerCount}
                          </td>
                          <td className="num" style={{ fontWeight: 700, fontSize: 15 }}>
                            {row.points}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            /* Full 10-Player Match Matrix */
            <div className="surface">
              <div className="surface-header">
                <div>
                  <h2 className="surface-title">
                    WK{detail.gameweek.weekNumber} — All Players&apos; Predictions
                  </h2>
                  <div className="surface-caption">
                    Green scorer = anytime scorer/NGS hit (+1). Gold pill = 6 pts (exact + scorer).
                  </div>
                </div>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th className="sticky-col" style={{ minWidth: 185 }}>
                        Fixture
                      </th>
                      <th className="center">Actual</th>
                      {detail.standings.map((st) => {
                        const parts = st.playerName.split(" ");
                        const shortLabel =
                          parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0];
                        return (
                          <th key={st.playerId} title={st.playerName}>
                            <div>{shortLabel}</div>
                            <div style={{ fontSize: 10, color: "var(--ink-primary)", marginTop: 2 }}>
                              {st.points} pts
                            </div>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {detail.fixtures.map((fx) => (
                      <tr key={fx.id}>
                        <td className="sticky-col" style={{ fontWeight: 600 }}>
                          <div>
                            {fx.homeTeam} vs {fx.awayTeam}
                          </div>
                          {fx.actualScorers.length > 0 && (
                            <div
                              style={{
                                fontSize: 11,
                                fontWeight: 400,
                                color: "var(--ink-muted)",
                                maxWidth: 210,
                                whiteSpace: "nowrap",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                              }}
                              title={fx.actualScorers.join(", ")}
                            >
                              {fx.actualScorers.join(", ")}
                            </div>
                          )}
                        </td>
                        <td className="center mono" style={{ fontWeight: 700 }}>
                          {fx.actualScore || "—"}
                        </td>
                        {detail.standings.map((st) => {
                          const cell = detail.allPredictions?.[st.playerId]?.[fx.id];
                          const bd = cell?.breakdown;
                          return (
                            <td key={st.playerId}>
                              <div className="matrix-cell">
                                <div className="matrix-top">
                                  <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                                    {cell?.predictedScore || "—"}
                                  </span>
                                  {bd ? (
                                    <span className={getPtsClass(bd.points)}>{bd.points}</span>
                                  ) : (
                                    <span className="pts-pill pts-0">·</span>
                                  )}
                                </div>
                                <span
                                  className={`matrix-scorer ${bd?.scorerHit ? "hit" : ""}`}
                                  title={cell?.predictedScorer || ""}
                                >
                                  {cell?.predictedScorer || "—"}
                                </span>
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Confirm Lock Modal */}
      {confirmOpen && detail && (
        <dialog
          aria-label="Confirm predictions"
          ref={(el) => {
            if (el && !el.open) el.showModal();
          }}
          onCancel={() => setConfirmOpen(false)}
          style={{ padding: 0, border: 0, margin: "auto", maxWidth: "95vw" }}
        >
          <div className="modal-card">
            <h3 style={{ fontSize: 19, marginBottom: 8 }}>Lock Your WK{selectedWeek} Picks?</h3>
            <p style={{ fontSize: 14, color: "var(--ink-secondary)", margin: "0 0 18px" }}>
              Once submitted, your predictions are locked and cannot be edited (per Ladsbet rules). Everyone
              else&apos;s picks remain hidden until first kickoff.
            </p>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={saving}
                onClick={() => setConfirmOpen(false)}
              >
                Review Again
              </button>
              <button
                id="confirm-lock-picks-btn"
                type="button"
                className="btn btn-primary"
                disabled={saving}
                onClick={handleConfirmSubmit}
              >
                {saving ? "Locking..." : "Yes, Submit & Lock"}
              </button>
            </div>
          </div>
        </dialog>
      )}
    </div>
  );
}
