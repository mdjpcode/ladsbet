import { getDb } from "@/lib/db";

const API_BASE = "https://v3.football.api-sports.io";
const LEAGUE_ID = Number(process.env.API_FOOTBALL_LEAGUE_ID || 39);
const SEASON = Number(process.env.API_FOOTBALL_SEASON || 2026);

const TEAM_ALIASES: Record<string, string> = {
  arsenal: "Arsenal",
  "aston villa": "Aston Villa",
  bournemouth: "Bournemouth",
  "afc bournemouth": "Bournemouth",
  brentford: "Brentford",
  brighton: "Brighton",
  "brighton & hove albion": "Brighton",
  "brighton and hove albion": "Brighton",
  chelsea: "Chelsea",
  coventry: "Coventry",
  "coventry city": "Coventry",
  "crystal palace": "Crystal Palace",
  "c palace": "Crystal Palace",
  everton: "Everton",
  fulham: "Fulham",
  hull: "Hull",
  "hull city": "Hull",
  ipswich: "Ipswich",
  "ipswich town": "Ipswich",
  leeds: "Leeds",
  "leeds united": "Leeds",
  liverpool: "Liverpool",
  "manchester city": "Man City",
  "man city": "Man City",
  "manchester united": "Man Utd",
  "man united": "Man Utd",
  "man utd": "Man Utd",
  "nottingham forest": "N Forest",
  "nottm forest": "N Forest",
  "notts forest": "N Forest",
  "notts f": "N Forest",
  "n forest": "N Forest",
  newcastle: "Newcastle",
  "newcastle united": "Newcastle",
  sunderland: "Sunderland",
  tottenham: "Tottenham",
  "tottenham hotspur": "Tottenham",
  spurs: "Tottenham",
};

export function canonicalTeamName(apiName: string): string {
  const key = apiName.trim().toLowerCase();
  return TEAM_ALIASES[key] || apiName.trim();
}

async function apiFootballFetch<T>(endpoint: string): Promise<T> {
  const apiKey = process.env.API_FOOTBALL_KEY;
  if (!apiKey) {
    throw new Error(
      "API_FOOTBALL_KEY is not configured. Add it to your environment variables (Vercel or .env.local) to enable live sync and squad refresh.",
    );
  }
  const res = await fetch(`${API_BASE}${endpoint}`, {
    headers: {
      "x-apisports-key": apiKey,
    },
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    throw new Error(`API-Football responded with HTTP ${res.status}`);
  }
  const data = (await res.json()) as { response?: T; errors?: Record<string, string> | string[] };
  if (data.errors && Object.keys(data.errors).length > 0) {
    const errMsg = Array.isArray(data.errors)
      ? data.errors.join(", ")
      : Object.values(data.errors).join(", ");
    throw new Error(`API-Football error: ${errMsg}`);
  }
  if (!Array.isArray(data.response)) throw new Error("Invalid provider response");
  return data.response as T;
}

interface ApiFixtureResponse {
  fixture: {
    id: number;
    date: string;
    status: { short: string };
  };
  teams: {
    home: { id: number; name: string };
    away: { id: number; name: string };
  };
  goals: {
    home: number | null;
    away: number | null;
  };
}

interface ApiEventResponse {
  type: string;
  detail: string;
  player: { id: number | null; name: string | null };
}

interface ApiTeamEntry {
  team: { id: number; name: string };
}

interface ApiSquadEntry {
  team: { id: number; name: string };
  players: Array<{
    id: number;
    name: string;
    number: number | null;
    position: string | null;
  }>;
}

const LIVE_OR_FINISHED_STATUSES = new Set(["1H", "HT", "2H", "ET", "BT", "P", "LIVE", "FT", "AET", "PEN"]);

export async function syncGameweekScores(weekNumber: number): Promise<{
  updatedCount: number;
  syncedFixtures: Array<{ home: string; away: string; score: string; status: string; scorers: string[] }>;
}> {
  const db = await getDb();
  if (weekNumber <= 14) throw new Error("Historical week");
  const week = await db.query<{ revision: number }>("SELECT revision FROM gameweeks WHERE week_number=$1", [
    weekNumber,
  ]);
  const existingFx = await db.query<{
    id: number;
    home_team: string;
    away_team: string;
    manual_result: boolean;
    api_fixture_id: number | null;
    actual_score: string;
    status: string;
  }>(
    `SELECT id, home_team, away_team, status,manual_result,api_fixture_id,actual_score FROM fixtures WHERE week_number = $1 ORDER BY match_index ASC`,
    [weekNumber],
  );

  if (existingFx.rows.length === 0) {
    throw new Error(`No fixtures found for WK${weekNumber}.`);
  }

  const roundParam = encodeURIComponent(`Regular Season - ${weekNumber}`);
  const apiFixtures = await apiFootballFetch<ApiFixtureResponse[]>(
    `/fixtures?league=${LEAGUE_ID}&season=${SEASON}&round=${roundParam}`,
  );

  const syncedFixtures: Array<{
    home: string;
    away: string;
    score: string;
    status: string;
    scorers: string[];
  }> = [];
  let updatedCount = 0;

  const changes: Array<{ sql: string; params: unknown[] }> = [];
  const stage = (sql: string, params: unknown[]) => changes.push({ sql, params });
  for (const fx of existingFx.rows) {
    if (fx.manual_result) continue;
    const match = apiFixtures.find(
      (af) =>
        canonicalTeamName(af.teams.home.name) === fx.home_team &&
        canonicalTeamName(af.teams.away.name) === fx.away_team,
    );
    if (!match || (fx.api_fixture_id && fx.api_fixture_id !== match.fixture.id))
      throw new Error("Fixture mismatch");

    const statusShort = match.fixture.status.short || "NS";
    const kickoffAt = match.fixture.date || null;

    if (
      !LIVE_OR_FINISHED_STATUSES.has(statusShort) ||
      match.goals.home === null ||
      match.goals.away === null
    ) {
      // Update kickoff time & api_fixture_id even before kickoff
      stage(
        `UPDATE fixtures SET scorer_ids=NULL,actual_score='',actual_scorers='[]'::jsonb,api_fixture_id = $1, kickoff_at = COALESCE($2, kickoff_at), status = $3 WHERE id = $4`,
        [match.fixture.id, kickoffAt, statusShort, fx.id],
      );
      continue;
    }

    const scoreStr = `${match.goals.home}-${match.goals.away}`;
    if (fx.api_fixture_id && fx.status === "FT" && statusShort === "FT" && fx.actual_score === scoreStr)
      continue;
    const scorers: string[] = [];
    const ids: Array<number | null> = [];

    if (match.goals.home + match.goals.away > 0) {
      const events = await apiFootballFetch<ApiEventResponse[]>(
        `/fixtures/events?fixture=${match.fixture.id}&type=goal`,
      );
      const seen = new Set<string>();
      let accounted = 0;
      for (const ev of events || []) {
        if (ev.type !== "Goal") continue;
        const detail = (ev.detail || "").toLowerCase();
        // Exclude Own Goals and Missed Penalties per league rules
        if (detail.includes("missed")) continue;
        if (detail.includes("own goal")) {
          accounted++;
          continue;
        }
        const pname = ev.player?.name?.trim();
        if (pname) {
          accounted++;
          ids.push(ev.player.id ?? null);
        }
        if (pname && !seen.has(pname)) {
          seen.add(pname);
          scorers.push(pname);
        }
      }
      if (accounted !== match.goals.home + match.goals.away) throw new Error("Goal events incomplete");
    }

    stage(
      `UPDATE fixtures
       SET api_fixture_id = $1,
           kickoff_at = COALESCE($2, kickoff_at),
           status = $3,
           actual_score = $4,
           actual_scorers = $5::jsonb,scorer_ids=$7::jsonb
       WHERE id = $6`,
      [
        match.fixture.id,
        kickoffAt,
        statusShort,
        scoreStr,
        JSON.stringify(scorers),
        fx.id,
        ids.includes(null) ? null : JSON.stringify(ids),
      ],
    );

    updatedCount += 1;
    syncedFixtures.push({
      home: fx.home_team,
      away: fx.away_team,
      score: scoreStr,
      status: statusShort,
      scorers,
    });
  }

  await db.transaction(async (tx) => {
    const current = await tx.query<{ revision: number }>(
      "SELECT revision FROM gameweeks WHERE week_number=$1 FOR UPDATE",
      [weekNumber],
    );
    if (current.rows[0].revision !== week.rows[0].revision) throw new Error("Concurrent edit");
    for (const change of changes) await tx.query(change.sql, change.params);
    // Check if all fixtures are finished
    const remaining = await tx.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM fixtures WHERE week_number = $1 AND status NOT IN ('FT', 'AET', 'PEN')`,
      [weekNumber],
    );
    const allFinished = Number(remaining.rows[0]?.cnt || "1") === 0;

    await tx.query(
      `UPDATE gameweeks
     SET last_synced_at = NOW(),
         revision=revision+1,is_completed=$2,
         deadline_at=LEAST(deadline_at,(SELECT MIN(kickoff_at) FROM fixtures WHERE week_number=$1)),
         is_locked=is_locked OR EXISTS(SELECT 1 FROM fixtures WHERE week_number=$1 AND (actual_score<>'' OR kickoff_at<=clock_timestamp()))
     WHERE week_number = $1`,
      [weekNumber, allFinished],
    );
  });
  return { updatedCount, syncedFixtures };
}

export async function refreshAllSquadsFromApi(): Promise<{
  teamsUpdated: number;
  playersUpserted: number;
}> {
  const db = await getDb();

  // First sync canonical API team IDs for this season's Premier League
  const apiTeams = await apiFootballFetch<ApiTeamEntry[]>(`/teams?league=${LEAGUE_ID}&season=${SEASON}`);

  for (const entry of apiTeams || []) {
    const canon = canonicalTeamName(entry.team.name);
    await db.query(`UPDATE teams SET api_team_id = $1 WHERE name = $2`, [entry.team.id, canon]);
  }

  const teams = await db.query<{ id: number; name: string; api_team_id: number | null }>(
    `SELECT id, name, api_team_id FROM teams ORDER BY name ASC`,
  );

  let teamsUpdated = 0;
  let playersUpserted = 0;

  for (const team of teams.rows) {
    if (!team.api_team_id) continue;
    const squadRes = await apiFootballFetch<ApiSquadEntry[]>(`/players/squads?team=${team.api_team_id}`);
    const squadPlayers = squadRes?.[0]?.players || [];
    if (
      !squadPlayers.length ||
      squadPlayers.some((p) => !p.name?.trim() || !p.id) ||
      new Set(squadPlayers.map((p) => p.name.trim())).size !== squadPlayers.length
    )
      throw new Error("Incomplete or ambiguous roster");

    // Replace squad with fresh official squad (keeps dropdown clean after transfers)
    await db.transaction(async (tx) => {
      await tx.query(`DELETE FROM squad_players WHERE team_id = $1 AND api_player_id IS NOT NULL`, [team.id]);
      for (const p of squadPlayers) {
        if (!p.name) continue;
        await tx.query(
          `INSERT INTO squad_players (team_id, name, api_player_id, position, shirt_number)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (team_id, name) DO UPDATE SET
           api_player_id = EXCLUDED.api_player_id,
           position = EXCLUDED.position,
           shirt_number = EXCLUDED.shirt_number`,
          [team.id, p.name.trim(), p.id, p.position || null, p.number || null],
        );
        playersUpserted += 1;
      }
    });
    teamsUpdated += 1;
  }

  if (teamsUpdated !== teams.rows.length) throw new Error("Incomplete team coverage");
  await db.query(
    `INSERT INTO app_settings (key, value) VALUES ('squads_last_refreshed_at', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [new Date().toISOString()],
  );

  return { teamsUpdated, playersUpserted };
}

export async function fetchRoundFixturesFromApi(weekNumber: number): Promise<{
  fixtures: Array<{
    homeTeam: string;
    awayTeam: string;
    kickoffAt: string;
    apiFixtureId: number;
  }>;
  earliestKickoff: string | null;
}> {
  const roundParam = encodeURIComponent(`Regular Season - ${weekNumber}`);
  const apiFixtures = await apiFootballFetch<ApiFixtureResponse[]>(
    `/fixtures?league=${LEAGUE_ID}&season=${SEASON}&round=${roundParam}`,
  );

  const sorted = [...(apiFixtures || [])].sort(
    (a, b) => new Date(a.fixture.date).getTime() - new Date(b.fixture.date).getTime(),
  );

  const fixtures = sorted.map((af) => ({
    homeTeam: canonicalTeamName(af.teams.home.name),
    awayTeam: canonicalTeamName(af.teams.away.name),
    kickoffAt: af.fixture.date,
    apiFixtureId: af.fixture.id,
  }));

  return {
    fixtures,
    earliestKickoff: fixtures[0]?.kickoffAt || null,
  };
}
