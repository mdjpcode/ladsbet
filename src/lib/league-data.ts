import { getDb, isGameweekLocked } from "@/lib/db";
import { scorePrediction, type ScoreBreakdown } from "@/lib/scoring";

export interface TeamInfo {
  id: number;
  name: string;
  shortName: string;
  color: string;
  apiTeamId: number | null;
}

export interface PlayerInfo {
  id: number;
  name: string;
  isAdmin: boolean;
}

export interface FixtureView {
  id: number;
  matchIndex: number;
  homeTeam: string;
  awayTeam: string;
  kickoffAt: string | null;
  status: string;
  actualScore: string;
  actualScorers: string[];
  scorerIds: number[] | null;
}

export interface PredictionCell {
  fixtureId: number;
  playerId: number;
  predictedScore: string;
  predictedScorer: string;
  breakdown: ScoreBreakdown | null;
}

export interface WeeklyStandingRow {
  playerId: number;
  playerName: string;
  points: number;
  exactCount: number;
  outcomeCount: number;
  scorerCount: number;
  submitted: boolean;
  rank: number;
}

export interface OverallStandingRow {
  playerId: number;
  playerName: string;
  totalPoints: number;
  weeklyWins: number;
  exactCount: number;
  bestWeek: number;
  rank: number;
  gapToLeader: number;
  weekPoints: Record<number, number>;
}

export async function getAllPlayers(): Promise<PlayerInfo[]> {
  const db = await getDb();
  const res = await db.query<{ id: number; name: string; is_admin: boolean }>(
    `SELECT id, name, is_admin FROM players ORDER BY name ASC`,
  );
  return res.rows.map((r) => ({ id: r.id, name: r.name, isAdmin: r.is_admin }));
}

export async function getTeamsAndSquads(): Promise<{
  teams: TeamInfo[];
  squadsByTeam: Record<string, Array<{ id: number; name: string; position: string | null }>>;
  squadsLastRefreshedAt: string | null;
}> {
  const db = await getDb();
  const teamsRes = await db.query<{
    id: number;
    name: string;
    short_name: string;
    color: string;
    api_team_id: number | null;
  }>(`SELECT id, name, short_name, color, api_team_id FROM teams ORDER BY name ASC`);

  const squadRes = await db.query<{
    id: number;
    team_name: string;
    name: string;
    position: string | null;
  }>(
    `SELECT sp.id, t.name AS team_name, sp.name, sp.position
     FROM squad_players sp
     JOIN teams t ON t.id = sp.team_id
     ORDER BY t.name ASC, sp.name ASC`,
  );

  const metaRes = await db.query<{ value: string }>(
    `SELECT value FROM app_settings WHERE key = 'squads_last_refreshed_at'`,
  );

  const squadsByTeam: Record<string, Array<{ id: number; name: string; position: string | null }>> = {};
  for (const t of teamsRes.rows) {
    squadsByTeam[t.name] = [];
  }
  for (const row of squadRes.rows) {
    if (!squadsByTeam[row.team_name]) squadsByTeam[row.team_name] = [];
    squadsByTeam[row.team_name].push({
      id: row.id,
      name: row.name,
      position: row.position,
    });
  }

  return {
    teams: teamsRes.rows.map((t) => ({
      id: t.id,
      name: t.name,
      shortName: t.short_name,
      color: t.color,
      apiTeamId: t.api_team_id,
    })),
    squadsByTeam,
    squadsLastRefreshedAt: metaRes.rows[0]?.value || null,
  };
}

export async function getGameweekList() {
  const db = await getDb();
  const res = await db.query<{
    week_number: number;
    revision: number;
    season: number;
    deadline_at: string | Date | null;
    is_locked: boolean;
    is_completed: boolean;
    last_synced_at: string | Date | null;
  }>(`SELECT * FROM gameweeks ORDER BY week_number ASC`);

  return res.rows.map((gw) => ({
    weekNumber: gw.week_number,
    season: gw.season,
    revision: gw.revision,
    deadlineAt: gw.deadline_at ? new Date(gw.deadline_at).toISOString() : null,
    isLocked: isGameweekLocked(gw),
    manualLocked: gw.is_locked,
    isCompleted: gw.is_completed,
    lastSyncedAt: gw.last_synced_at ? new Date(gw.last_synced_at).toISOString() : null,
  }));
}

export async function getGameweekDetail(weekNumber: number, viewer: { playerId: number; isAdmin: boolean }) {
  const db = await getDb();
  const gwRes = await db.query<{
    week_number: number;
    revision: number;
    season: number;
    deadline_at: string | Date | null;
    is_locked: boolean;
    is_completed: boolean;
    last_synced_at: string | Date | null;
  }>(`SELECT * FROM gameweeks WHERE week_number = $1`, [weekNumber]);

  if (gwRes.rows.length === 0) return null;
  const gw = gwRes.rows[0];
  const locked = isGameweekLocked(gw);

  const [players, fxRes, subRes, predRes] = await Promise.all([
    getAllPlayers(),
    db.query<{
      id: number;
      match_index: number;
      home_team: string;
      away_team: string;
      kickoff_at: string | Date | null;
      status: string;
      actual_score: string;
      actual_scorers: string[] | string;
      scorer_ids: number[] | null;
    }>(`SELECT id, match_index, home_team, away_team, kickoff_at, status,
       CASE WHEN status IN ('FT','AET','PEN') THEN actual_score ELSE '' END AS actual_score,
       CASE WHEN status IN ('FT','AET','PEN') THEN actual_scorers ELSE '[]'::jsonb END AS actual_scorers,
       CASE WHEN status IN ('FT','AET','PEN') THEN scorer_ids END AS scorer_ids
       FROM fixtures WHERE week_number = $1 ORDER BY match_index ASC`, [weekNumber]),
    db.query<{ player_id: number; submitted_at: string | Date }>(
      `SELECT player_id, submitted_at FROM week_submissions WHERE week_number = $1`,
      [weekNumber],
    ),
    db.query<{
      fixture_id: number;
      player_id: number;
      predicted_score: string;
      predicted_scorer: string;
      override_points: number | null;
      scorer_api_id: number | null;
    }>(
      `SELECT p.fixture_id, p.player_id, p.predicted_score, p.predicted_scorer, p.scorer_api_id,p.override_points
       FROM predictions p
       JOIN fixtures f ON f.id = p.fixture_id
       WHERE f.week_number = $1 AND (p.player_id=$2 OR ($3 AND EXISTS
        (SELECT 1 FROM week_submissions s WHERE s.week_number=f.week_number AND s.player_id=p.player_id)))`,
      [weekNumber, viewer.playerId, locked],
    ),
  ]);

  const fixtures: FixtureView[] = fxRes.rows.map((f) => ({
    id: f.id,
    matchIndex: f.match_index,
    homeTeam: f.home_team,
    awayTeam: f.away_team,
    kickoffAt: f.kickoff_at ? new Date(f.kickoff_at).toISOString() : null,
    status: f.status,
    actualScore: f.actual_score || "",
    scorerIds: f.scorer_ids,
    actualScorers: Array.isArray(f.actual_scorers)
      ? f.actual_scorers
      : typeof f.actual_scorers === "string"
        ? JSON.parse(f.actual_scorers)
        : [],
  }));

  const fixtureMap = new Map(fixtures.map((f) => [f.id, f]));
  const submittedIds = new Set(subRes.rows.map((s) => s.player_id));
  const submittedAtMap = new Map(
    subRes.rows.map((s) => [s.player_id, new Date(s.submitted_at).toISOString()]),
  );

  // CRITICAL RULE: Keep other players' predictions strictly hidden until gameweek is locked!
  const revealAll = locked;

  const myPredictions: Record<number, PredictionCell> = {};
  const allPredictions: Record<number, Record<number, PredictionCell>> = {};

  const scoreTotals = new Map<
    number,
    { points: number; exactCount: number; outcomeCount: number; scorerCount: number }
  >();
  for (const pl of players) {
    scoreTotals.set(pl.id, { points: 0, exactCount: 0, outcomeCount: 0, scorerCount: 0 });
    allPredictions[pl.id] = {};
  }

  for (const row of predRes.rows) {
    const fx = fixtureMap.get(row.fixture_id);
    if (!fx) continue;

    const breakdown = scorePrediction({
      predictedScore: row.predicted_score,
      predictedScorer: row.predicted_scorer,
      actualScore: fx.actualScore,
      actualScorers: fx.actualScorers,
      overridePoints: row.override_points,
      scorerId: row.scorer_api_id,
      actualIds: fx.scorerIds,
    });

    if (breakdown && submittedIds.has(row.player_id)) {
      const agg = scoreTotals.get(row.player_id);
      if (agg) {
        agg.points += breakdown.points;
        if (breakdown.exactHit) agg.exactCount += 1;
        if (breakdown.outcomeHit) agg.outcomeCount += 1;
        if (breakdown.scorerHit) agg.scorerCount += 1;
      }
    }

    const cell: PredictionCell = {
      fixtureId: row.fixture_id,
      playerId: row.player_id,
      predictedScore: row.predicted_score,
      predictedScorer: row.predicted_scorer,
      breakdown,
    };

    if (row.player_id === viewer.playerId && (!locked || submittedIds.has(row.player_id))) {
      myPredictions[row.fixture_id] = cell;
    }

    if (revealAll && submittedIds.has(row.player_id)) {
      allPredictions[row.player_id][row.fixture_id] = cell;
    }
  }

  const standings: WeeklyStandingRow[] = players
    .map((p) => {
      const agg = scoreTotals.get(p.id)!;
      return {
        playerId: p.id,
        playerName: p.name,
        points: agg.points,
        exactCount: agg.exactCount,
        outcomeCount: agg.outcomeCount,
        scorerCount: agg.scorerCount,
        submitted: submittedIds.has(p.id),
        rank: 1,
      };
    })
    .sort(
      (a, b) =>
        b.points - a.points || b.exactCount - a.exactCount || a.playerName.localeCompare(b.playerName),
    );

  // Competition ranking (1, 1, 3...)
  for (let i = 0; i < standings.length; i++) {
    if (i > 0 && standings[i].points === standings[i - 1].points) {
      standings[i].rank = standings[i - 1].rank;
    } else {
      standings[i].rank = i + 1;
    }
  }

  const submissions = players.map((p) => ({
    playerId: p.id,
    playerName: p.name,
    submitted: submittedIds.has(p.id),
    submittedAt: submittedAtMap.get(p.id) || null,
  }));

  return {
    gameweek: {
      weekNumber: gw.week_number,
      season: gw.season,
      revision: gw.revision,
      deadlineAt: gw.deadline_at ? new Date(gw.deadline_at).toISOString() : null,
      isLocked: locked,
      manualLocked: gw.is_locked,
      isCompleted: gw.is_completed,
      lastSyncedAt: gw.last_synced_at ? new Date(gw.last_synced_at).toISOString() : null,
    },
    fixtures,
    mySubmitted: submittedIds.has(viewer.playerId),
    myPredictions,
    allPredictions: revealAll ? allPredictions : null,
    submissions,
    standings: revealAll ? standings : [],
  };
}

export async function getOverallStandings(): Promise<{
  scoredWeeks: number[];
  weeks: number[];
  standings: OverallStandingRow[];
}> {
  const db = await getDb();
  const [players, gwRes, fxRes, predRes] = await Promise.all([
    getAllPlayers(),
    db.query<{
      week_number: number;
      is_locked: boolean;
      is_completed: boolean;
      deadline_at: string | Date | null;
    }>(`SELECT week_number, is_locked, is_completed, deadline_at FROM gameweeks ORDER BY week_number ASC`),
    db.query<{
      id: number;
      week_number: number;
      actual_score: string;
      actual_scorers: string[] | string;
      scorer_ids: number[] | null;
    }>(`SELECT id, week_number, actual_score, actual_scorers,scorer_ids FROM fixtures WHERE status IN ('FT','AET','PEN') OR week_number <= 14`),
    db.query<{
      fixture_id: number;
      player_id: number;
      predicted_score: string;
      predicted_scorer: string;
      override_points: number | null;
      scorer_api_id: number | null;
    }>(`SELECT p.fixture_id,p.player_id,p.predicted_score,p.predicted_scorer,p.scorer_api_id,p.override_points FROM predictions p
       JOIN fixtures f ON f.id=p.fixture_id JOIN gameweeks g ON g.week_number=f.week_number
       JOIN week_submissions s ON s.week_number=g.week_number AND s.player_id=p.player_id
       WHERE g.is_locked OR g.is_completed OR g.deadline_at <= NOW()`),
  ]);

  const fixtureMap = new Map(
    fxRes.rows.map((f) => [
      f.id,
      {
        weekNumber: f.week_number,
        actualScore: f.actual_score || "",
        scorerIds: f.scorer_ids,
        actualScorers: Array.isArray(f.actual_scorers)
          ? f.actual_scorers
          : typeof f.actual_scorers === "string"
            ? JSON.parse(f.actual_scorers)
            : [],
      },
    ]),
  );

  // Determine weeks that have at least one scored result
  const weeksWithResults = new Set<number>();
  for (const fx of fxRes.rows) {
    if (fx.actual_score && fx.actual_score.trim().length > 0) {
      weeksWithResults.add(fx.week_number);
    }
  }
  const weeks = gwRes.rows.map((g) => g.week_number);

  const playerWeekPts = new Map<number, Record<number, number>>();
  const playerExacts = new Map<number, number>();
  for (const p of players) {
    const wp: Record<number, number> = {};
    for (const w of weeks) wp[w] = 0;
    playerWeekPts.set(p.id, wp);
    playerExacts.set(p.id, 0);
  }

  for (const pr of predRes.rows) {
    const fx = fixtureMap.get(pr.fixture_id);
    if (!fx) continue;
    const bd = scorePrediction({
      predictedScore: pr.predicted_score,
      predictedScorer: pr.predicted_scorer,
      actualScore: fx.actualScore,
      actualScorers: fx.actualScorers,
      overridePoints: pr.override_points,
      scorerId: pr.scorer_api_id,
      actualIds: fx.scorerIds,
    });
    if (!bd) continue;
    const wp = playerWeekPts.get(pr.player_id);
    if (wp) {
      wp[fx.weekNumber] = (wp[fx.weekNumber] || 0) + bd.points;
    }
    if (bd.exactHit) {
      playerExacts.set(pr.player_id, (playerExacts.get(pr.player_id) || 0) + 1);
    }
  }

  // Count weekly wins across completed weeks (or weeks with all results)
  const completedWeeks = new Set(gwRes.rows.filter((g) => g.is_completed).map((g) => g.week_number));
  const weeklyWins = new Map<number, number>();
  for (const p of players) weeklyWins.set(p.id, 0);

  for (const w of completedWeeks) {
    let maxPts = -1;
    for (const p of players) {
      const pts = playerWeekPts.get(p.id)?.[w] || 0;
      if (pts > maxPts) maxPts = pts;
    }
    if (maxPts > 0) {
      for (const p of players) {
        if ((playerWeekPts.get(p.id)?.[w] || 0) === maxPts) {
          weeklyWins.set(p.id, (weeklyWins.get(p.id) || 0) + 1);
        }
      }
    }
  }

  const rows: OverallStandingRow[] = players
    .map((p) => {
      const wp = playerWeekPts.get(p.id)!;
      let total = 0;
      let bestWeek = 0;
      for (const w of weeks) {
        const pts = wp[w] || 0;
        total += pts;
        if (weeksWithResults.has(w) && pts > bestWeek) {
          bestWeek = pts;
        }
      }
      return {
        playerId: p.id,
        playerName: p.name,
        totalPoints: total,
        weeklyWins: weeklyWins.get(p.id) || 0,
        exactCount: playerExacts.get(p.id) || 0,
        bestWeek,
        rank: 1,
        gapToLeader: 0,
        weekPoints: wp,
      };
    })
    .sort(
      (a, b) =>
        b.totalPoints - a.totalPoints ||
        b.weeklyWins - a.weeklyWins ||
        a.playerName.localeCompare(b.playerName),
    );

  const leaderPts = rows[0]?.totalPoints || 0;
  for (let i = 0; i < rows.length; i++) {
    rows[i].gapToLeader = rows[i].totalPoints - leaderPts;
    if (i > 0 && rows[i].totalPoints === rows[i - 1].totalPoints) {
      rows[i].rank = rows[i - 1].rank;
    } else {
      rows[i].rank = i + 1;
    }
  }

  return { weeks, scoredWeeks: [...weeksWithResults], standings: rows };
}
