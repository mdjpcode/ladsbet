"use client";

import { useEffect, useState } from "react";
import { Trophy } from "lucide-react";
import type { OverallStanding, SessionUser } from "@/components/types";

interface StandingsViewProps {
  session: SessionUser;
  onOpenWeek: (weekNumber: number) => void;
}

export function StandingsView({ session, onOpenWeek }: StandingsViewProps) {
  const [scoredWeeks, setScoredWeeks] = useState<number[]>([]);
  const [weeks, setWeeks] = useState<number[]>([]);
  const [standings, setStandings] = useState<OverallStanding[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      setError(null);
      try {
        const res = await fetch("/api/standings", { cache: "no-store" });
        if (res.status === 401) {
          location.reload();
          return;
        }
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || "Failed to load standings.");
          return;
        }
        setScoredWeeks(data.scoredWeeks || []);
        setWeeks(data.weeks || []);
        setStandings(data.standings || []);
      } catch {
        setError("Could not reach server.");
      } finally {
        setLoading(false);
      }
    }
    load();
    const timer = setInterval(() => {
      if (!document.hidden) load();
    }, 60000);
    return () => clearInterval(timer);
  }, []);

  const leader = standings[0];
  const me = standings.find((s) => s.playerId === session.playerId);
  const bestSingleWeek = standings.reduce(
    (best, row) => (row.bestWeek > best.pts ? { pts: row.bestWeek, name: row.playerName } : best),
    { pts: 0, name: "—" },
  );

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">26/27 Season Standings</h1>
          <p className="page-subtitle">
            WK1–WK14 imported from spreadsheet • Live dynamic scoring from WK15 onward
          </p>
        </div>
      </div>

      {error && (
        <div className="status-banner error">
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="surface surface-padded" style={{ color: "var(--ink-muted)" }}>
          Loading season standings...
        </div>
      ) : (
        <div className="stack">
          {/* Summary KPI Strip */}
          <div className="kpi-strip">
            <div className="kpi-card">
              <div className="kpi-label">League Leader</div>
              <div className="kpi-value" style={{ fontSize: 20 }}>
                {leader
                  ? standings
                      .filter((r) => r.rank === 1)
                      .map((r) => r.playerName)
                      .join(" & ")
                  : "—"}
              </div>
              <div className="kpi-meta">{leader ? `${leader.totalPoints} pts` : ""}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Your Position</div>
              <div className="kpi-value">#{me?.rank ?? "—"}</div>
              <div className="kpi-meta">
                {me
                  ? `${me.totalPoints} pts (${me.gapToLeader === 0 ? "Leading" : `${me.gapToLeader} behind`})`
                  : ""}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Highest Gameweek</div>
              <div className="kpi-value">{bestSingleWeek.pts} pts</div>
              <div className="kpi-meta">{bestSingleWeek.name}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Weeks Scored</div>
              <div className="kpi-value">{scoredWeeks.length}</div>
              <div className="kpi-meta">of 38 gameweeks</div>
            </div>
          </div>

          {/* Main Overall Ranking Table */}
          <div className="surface">
            <div className="surface-header">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Trophy size={17} color="var(--accent-gold)" />
                <h2 className="surface-title">Overall Table</h2>
              </div>
              <span className="surface-caption">Top 3 win end-of-season prizes</span>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ width: 52 }}>Pos</th>
                    <th>Player</th>
                    <th className="num">Total Pts</th>
                    <th className="num">Gap</th>
                    <th className="num">Wk Wins</th>
                    <th className="num">Exacts</th>
                    <th className="num">Best Wk</th>
                    <th>Recent Form</th>
                  </tr>
                </thead>
                <tbody>
                  {standings.map((row) => {
                    const last5 = scoredWeeks.slice(-5);
                    return (
                      <tr key={row.playerId} className={row.playerId === session.playerId ? "row-me" : ""}>
                        <td className="mono" style={{ fontWeight: 700 }}>
                          {row.rank <= 3 ? (
                            <span className={`badge ${row.rank === 1 ? "badge-gold" : "badge-neutral"}`}>
                              {row.rank}
                            </span>
                          ) : (
                            row.rank
                          )}
                        </td>
                        <td style={{ fontWeight: 600 }}>
                          {row.playerName}
                          {row.playerId === session.playerId && (
                            <span className="badge badge-green" style={{ marginLeft: 8, fontSize: 10 }}>
                              You
                            </span>
                          )}
                        </td>
                        <td className="num" style={{ fontWeight: 700, fontSize: 16 }}>
                          {row.totalPoints}
                        </td>
                        <td className="num" style={{ color: "var(--ink-muted)" }}>
                          {row.gapToLeader === 0 ? "—" : row.gapToLeader}
                        </td>
                        <td className="num">{row.weeklyWins}</td>
                        <td className="num">{row.exactCount}</td>
                        <td className="num">{row.bestWeek}</td>
                        <td>
                          <div style={{ display: "flex", gap: 4 }}>
                            {last5.map((w) => {
                              const pts = row.weekPoints[w] || 0;
                              return (
                                <button
                                  key={w}
                                  type="button"
                                  title={`WK${w}: ${pts} pts`}
                                  onClick={() => onOpenWeek(w)}
                                  className="mono"
                                  style={{
                                    border: "1px solid var(--border-hairline)",
                                    background:
                                      pts >= 20
                                        ? "var(--accent-pitch-soft)"
                                        : pts <= 8
                                          ? "var(--accent-red-soft)"
                                          : "var(--bg-subtle)",
                                    color:
                                      pts >= 20
                                        ? "var(--accent-pitch)"
                                        : pts <= 8
                                          ? "var(--accent-red)"
                                          : "var(--ink-secondary)",
                                    borderRadius: 5,
                                    padding: "2px 6px",
                                    fontSize: 11.5,
                                    fontWeight: 700,
                                  }}
                                >
                                  {pts}
                                </button>
                              );
                            })}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Week-by-Week Ledger */}
          <div className="surface">
            <div className="surface-header">
              <div>
                <h2 className="surface-title">Week-by-Week Points Ledger</h2>
                <div className="surface-caption">
                  Click any gameweek header to view its matches &amp; picks
                </div>
              </div>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th className="sticky-col" style={{ minWidth: 155 }}>
                      Player
                    </th>
                    {weeks.map((w) => (
                      <th key={w} className="num">
                        <button
                          type="button"
                          onClick={() => onOpenWeek(w)}
                          style={{
                            background: "none",
                            border: "none",
                            padding: 0,
                            font: "inherit",
                            color: "var(--accent-pitch)",
                            textDecoration: "underline",
                            textUnderlineOffset: 3,
                          }}
                        >
                          WK{w}
                        </button>
                      </th>
                    ))}
                    <th className="num">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {standings.map((row) => (
                    <tr key={row.playerId} className={row.playerId === session.playerId ? "row-me" : ""}>
                      <td className="sticky-col" style={{ fontWeight: 600 }}>
                        {row.playerName}
                      </td>
                      {weeks.map((w) => {
                        const pts = row.weekPoints[w] ?? 0;
                        const isScored = scoredWeeks.includes(w);
                        return (
                          <td
                            key={w}
                            className="num"
                            style={{
                              color: !isScored
                                ? "var(--ink-muted)"
                                : pts >= 20
                                  ? "var(--accent-pitch)"
                                  : "var(--ink-primary)",
                              fontWeight: pts >= 20 ? 700 : 500,
                            }}
                          >
                            {isScored ? pts : "·"}
                          </td>
                        );
                      })}
                      <td className="num" style={{ fontWeight: 700 }}>
                        {row.totalPoints}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
