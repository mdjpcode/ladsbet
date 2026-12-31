"use client";
import { Mark } from "./Sports";

import { useCallback, useEffect, useState } from "react";
import { BookOpen, CalendarCheck, LogOut, Shield, Trophy } from "lucide-react";
import { LoginView } from "@/components/LoginView";
import { GameweekView, type DraftPick } from "@/components/GameweekView";
import { StandingsView } from "@/components/StandingsView";
import { RulesView } from "@/components/RulesView";
import { AdminView } from "@/components/AdminView";
import type { GameweekSummary, PlayerItem, SessionUser, SquadPlayerItem, TeamItem } from "@/components/types";

type ActiveTab = "predictions" | "standings" | "rules" | "admin";

export function LadsbetApp() {
  const [drafts] = useState(() => new Map<number, Record<number, DraftPick>>());
  const [failed, setFailed] = useState(false);
  const [booting, setBooting] = useState(true);
  const [session, setSession] = useState<SessionUser | null>(null);
  const [players, setPlayers] = useState<PlayerItem[]>([]);
  const [gameweeks, setGameweeks] = useState<GameweekSummary[]>([]);
  const [teams, setTeams] = useState<TeamItem[]>([]);
  const [squadsByTeam, setSquadsByTeam] = useState<Record<string, SquadPlayerItem[]>>({});
  const [footballEnabled, setFootballEnabled] = useState(false);
  const [squadsLastRefreshedAt, setSquadsLastRefreshedAt] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>("predictions");
  const [selectedWeek, setSelectedWeek] = useState<number>(16);

  const loadGlobalLeagueData = useCallback(
    async (pickDefaultWeek = false) => {
      const [meRes, gwRes] = await Promise.all([
        fetch("/api/auth/me", { cache: "no-store" }),
        fetch("/api/gameweeks", { cache: "no-store" }),
      ]);

      if (!meRes.ok) throw new Error("Session unavailable");
      if (meRes.ok) {
        const meData = await meRes.json();
        setPlayers(meData.players || []);
        if (!meData.session) {
          drafts.clear();
          setGameweeks([]);
          setActiveTab("predictions");
        }
        setSession(meData.session || null);
      }

      if (!gwRes.ok && gwRes.status !== 401) setFailed(true);
      if (gwRes.ok) {
        const gwData = await gwRes.json();
        const list = (gwData.gameweeks || []) as GameweekSummary[];
        setGameweeks(list);
        setFootballEnabled(gwData.footballEnabled === true);
        setTeams(gwData.teams || []);
        setSquadsByTeam(gwData.squadsByTeam || {});
        setSquadsLastRefreshedAt(gwData.squadsLastRefreshedAt || null);

        if (pickDefaultWeek && list.length > 0) {
          // Default to the earliest open gameweek (e.g. WK16), or latest gameweek if all locked
          const firstOpen = list.find((g) => !g.isLocked);
          const latest = list[list.length - 1];
          setSelectedWeek(firstOpen ? firstOpen.weekNumber : latest.weekNumber);
        }
      }
    },
    [drafts],
  );

  useEffect(() => {
    async function init() {
      try {
        const res = await fetch("/api/auth/me", { cache: "no-store" });
        if (!res.ok) throw new Error();
        const data = await res.json();
        setPlayers(data.players || []);
        if (data.session) {
          setSession(data.session);
          await loadGlobalLeagueData(true);
        }
      } catch {
        setFailed(true);
      } finally {
        setBooting(false);
      }
    }
    init();
  }, [loadGlobalLeagueData]);

  async function handleLoggedIn(user: SessionUser) {
    drafts.clear();
    setSession(user);
    try {
      await loadGlobalLeagueData(true);
    } catch {
      setFailed(true);
    }
  }

  async function handleLogout() {
    const result = await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    if (!result?.ok) {
      window.alert("Sign out failed. Retry before leaving this device.");
      return;
    }
    drafts.clear();
    setGameweeks([]);
    setSession(null);
    setActiveTab("predictions");
  }

  function handleJumpToWeek(wk: number) {
    window.scrollTo(0, 0);
    setSelectedWeek(wk);
    setActiveTab("predictions");
  }

  if (failed)
    return (
      <main role="alert">
        League unavailable. <button onClick={() => location.reload()}>Retry</button>
      </main>
    );
  if (booting) {
    return (
      <div className="login-shell">
        <div style={{ color: "var(--ink-primary)", fontFamily: "var(--font-display)", fontSize: 18 }}>
          Loading Ladsbet 26/27...
        </div>
      </div>
    );
  }

  if (!session) {
    return <LoginView players={players} onLoggedIn={handleLoggedIn} />;
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <Mark />
            <div className="brand-text">
              <span className="brand-title">Ladsbet</span>
              <span className="brand-sub">Season 26/27</span>
            </div>
          </div>

          <nav onClick={() => window.scrollTo(0, 0)} className="nav-tabs" aria-label="Primary navigation">
            <button
              id="nav-predictions"
              aria-current={activeTab === "predictions" ? "page" : undefined}
              type="button"
              className={`nav-tab ${activeTab === "predictions" ? "active" : ""}`}
              onClick={() => setActiveTab("predictions")}
            >
              <CalendarCheck size={15} />
              Predictions
            </button>
            <button
              id="nav-standings"
              aria-current={activeTab === "standings" ? "page" : undefined}
              type="button"
              className={`nav-tab ${activeTab === "standings" ? "active" : ""}`}
              onClick={() => setActiveTab("standings")}
            >
              <Trophy size={15} />
              Standings
            </button>
            <button
              id="nav-rules"
              aria-current={activeTab === "rules" ? "page" : undefined}
              type="button"
              className={`nav-tab ${activeTab === "rules" ? "active" : ""}`}
              onClick={() => setActiveTab("rules")}
            >
              <BookOpen size={15} />
              Rules
            </button>
            {session.isAdmin && (
              <button
                id="nav-admin"
                aria-current={activeTab === "admin" ? "page" : undefined}
                type="button"
                className={`nav-tab ${activeTab === "admin" ? "active" : ""}`}
                onClick={() => setActiveTab("admin")}
              >
                <Shield size={15} />
                Admin
              </button>
            )}
          </nav>

          <div className="user-pill">
            <span className="user-name-badge">
              {session.playerName}
              {session.isAdmin && <span className="admin-chip">Admin</span>}
            </span>
            <button
              id="logout-btn"
              type="button"
              className="btn-ghost-inv"
              onClick={handleLogout}
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut size={14} />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="main-container">
        {activeTab === "predictions" && gameweeks.length > 0 && (
          <GameweekView
            key={session.playerId + "-" + selectedWeek}
            drafts={drafts}
            session={session}
            gameweeks={gameweeks}
            selectedWeek={selectedWeek}
            onSelectWeek={setSelectedWeek}
            teams={teams}
            squadsByTeam={squadsByTeam}
            onDataChanged={() => loadGlobalLeagueData(false)}
          />
        )}

        {activeTab === "standings" && <StandingsView session={session} onOpenWeek={handleJumpToWeek} />}

        {activeTab === "rules" && <RulesView />}

        {activeTab === "admin" && session.isAdmin && (
          <AdminView
            footballEnabled={footballEnabled}
            session={session}
            players={players}
            gameweeks={gameweeks}
            teams={teams}
            squadsByTeam={squadsByTeam}
            squadsLastRefreshedAt={squadsLastRefreshedAt}
            onRefreshGlobal={() => loadGlobalLeagueData(false)}
          />
        )}
      </main>
    </div>
  );
}
