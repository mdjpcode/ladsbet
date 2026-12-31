import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import seedData from "@/data/seed-season-2627.json";
import { encryptPin, generateSecurePin, hashPin } from "@/lib/auth";

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
}

export interface DbClient {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
}

interface GlobalDbState {
  client?: DbClient;
  initPromise?: Promise<DbClient>;
  sessionSecret?: string;
}

const globalForDb = globalThis as unknown as { __ladsbetDb?: GlobalDbState };
if (!globalForDb.__ladsbetDb) {
  globalForDb.__ladsbetDb = {};
}

async function createRawClient(): Promise<DbClient> {
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl && (databaseUrl.startsWith("postgres://") || databaseUrl.startsWith("postgresql://"))) {
    const { Pool } = await import("pg");
    const useSsl =
      !databaseUrl.includes("localhost") &&
      !databaseUrl.includes("127.0.0.1") &&
      !databaseUrl.includes("sslmode=disable");
    const pool = new Pool({
      connectionString: databaseUrl,
      ssl: useSsl ? { rejectUnauthorized: false } : undefined,
      max: 5,
    });
    return {
      async query<T = Record<string, unknown>>(sql: string, params?: unknown[]) {
        const res = await pool.query(sql, params);
        return { rows: res.rows as T[] };
      },
    };
  }

  if (process.env.K_SERVICE || process.env.VERCEL) {
    throw new Error(
      "DATABASE_URL is not configured. Set your Neon or Supabase PostgreSQL connection string in Cloud Run environment variables."
    );
  }

  // Local embedded PostgreSQL (PGlite) for zero-config local dev & testing
  const { PGlite } = await import("@electric-sql/pglite");
  const dataDir = path.join(process.cwd(), "data", "ladsbet-pg");
  fs.mkdirSync(dataDir, { recursive: true });
  const pg = new PGlite(dataDir);
  await pg.waitReady;

  return {
    async query<T = Record<string, unknown>>(sql: string, params?: unknown[]) {
      const res = await pg.query<T>(sql, params);
      return { rows: res.rows };
    },
  };
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS players (
    id SERIAL PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    pin_hash TEXT NOT NULL,
    pin_encrypted TEXT,
    is_admin BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE players ADD COLUMN IF NOT EXISTS pin_encrypted TEXT`,
  `CREATE TABLE IF NOT EXISTS teams (
    id SERIAL PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    short_name TEXT NOT NULL,
    color TEXT NOT NULL,
    api_team_id INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS squad_players (
    id SERIAL PRIMARY KEY,
    team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    api_player_id INTEGER,
    position TEXT,
    shirt_number INTEGER,
    UNIQUE(team_id, name)
  )`,
  `CREATE TABLE IF NOT EXISTS gameweeks (
    week_number INTEGER PRIMARY KEY,
    season INTEGER NOT NULL DEFAULT 2026,
    deadline_at TIMESTAMPTZ,
    is_locked BOOLEAN NOT NULL DEFAULT FALSE,
    is_completed BOOLEAN NOT NULL DEFAULT FALSE,
    last_synced_at TIMESTAMPTZ
  )`,
  `CREATE TABLE IF NOT EXISTS fixtures (
    id SERIAL PRIMARY KEY,
    week_number INTEGER NOT NULL REFERENCES gameweeks(week_number) ON DELETE CASCADE,
    match_index INTEGER NOT NULL,
    home_team TEXT NOT NULL,
    away_team TEXT NOT NULL,
    kickoff_at TIMESTAMPTZ,
    api_fixture_id INTEGER,
    status TEXT NOT NULL DEFAULT 'NS',
    actual_score TEXT NOT NULL DEFAULT '',
    actual_scorers JSONB NOT NULL DEFAULT '[]'::jsonb,
    own_goals JSONB NOT NULL DEFAULT '[]'::jsonb,
    result_source TEXT NOT NULL DEFAULT 'manual',
    manual_override BOOLEAN NOT NULL DEFAULT FALSE,
    UNIQUE(week_number, match_index)
  )`,
  `ALTER TABLE fixtures ADD COLUMN IF NOT EXISTS own_goals JSONB NOT NULL DEFAULT '[]'::jsonb`,
  `ALTER TABLE fixtures ADD COLUMN IF NOT EXISTS result_source TEXT NOT NULL DEFAULT 'manual'`,
  `ALTER TABLE fixtures ADD COLUMN IF NOT EXISTS manual_override BOOLEAN NOT NULL DEFAULT FALSE`,
  `CREATE TABLE IF NOT EXISTS predictions (
    id SERIAL PRIMARY KEY,
    fixture_id INTEGER NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
    player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    predicted_score TEXT NOT NULL DEFAULT '',
    predicted_scorer TEXT NOT NULL DEFAULT '',
    override_points INTEGER,
    submitted_at TIMESTAMPTZ,
    UNIQUE(fixture_id, player_id)
  )`,
  `CREATE TABLE IF NOT EXISTS week_submissions (
    week_number INTEGER NOT NULL REFERENCES gameweeks(week_number) ON DELETE CASCADE,
    player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (week_number, player_id)
  )`,
];

async function initAndSeed(client: DbClient): Promise<void> {
  for (const stmt of SCHEMA_STATEMENTS) {
    await client.query(stmt);
  }

  // Ensure a persistent session secret exists in app_settings
  let secretRow = await client.query<{ value: string }>(
    `SELECT value FROM app_settings WHERE key = 'session_secret'`
  );
  if (secretRow.rows.length === 0) {
    const generated = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
    await client.query(
      `INSERT INTO app_settings (key, value) VALUES ('session_secret', $1) ON CONFLICT (key) DO NOTHING`,
      [generated]
    );
    secretRow = await client.query<{ value: string }>(
      `SELECT value FROM app_settings WHERE key = 'session_secret'`
    );
  }
  const activeSecret = process.env.SESSION_SECRET || secretRow.rows[0]?.value || "ladsbet-fallback-secret-change-in-prod";

  // 1. Seed players, teams, and initial squads once (seeded_v1)
  const seededCheck = await client.query<{ value: string }>(
    `SELECT value FROM app_settings WHERE key = 'seeded_v1'`
  );
  if (seededCheck.rows.length === 0) {
    const adminPlayerName = process.env.ADMIN_PLAYER_NAME || "Michael Power";
    const adminBootstrapPin = process.env.ADMIN_PIN;
    const generatedPins: Array<{ name: string; pin: string; isAdmin: boolean }> = [];

    for (const playerName of seedData.players) {
      const isAdmin = playerName === adminPlayerName;
      const pin =
        isAdmin && adminBootstrapPin && /^\d{6}$/.test(adminBootstrapPin)
          ? adminBootstrapPin
          : generateSecurePin();
      const pinHash = hashPin(pin);
      const pinEncrypted = encryptPin(pin, activeSecret);

      await client.query<{ id: number }>(
        `INSERT INTO players (name, pin_hash, pin_encrypted, is_admin)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (name) DO UPDATE SET is_admin = EXCLUDED.is_admin, pin_encrypted = COALESCE(players.pin_encrypted, EXCLUDED.pin_encrypted)
         RETURNING id`,
        [playerName, pinHash, pinEncrypted, isAdmin]
      );
      generatedPins.push({ name: playerName, pin, isAdmin });
    }

    // Save initial PINs locally in non-production (gitignored data/ folder) so the owner can distribute or test them
    if (!process.env.VERCEL && !process.env.K_SERVICE) {
      try {
        const pinsPath = path.join(process.cwd(), "data", "initial-pins.txt");
        fs.mkdirSync(path.dirname(pinsPath), { recursive: true });
        const lines = [
          "# Ladsbet 26/27 — Initial Generated 6-Digit PINs (DO NOT COMMIT)",
          "# Regenerate any player's PIN anytime inside the Admin panel.",
          "",
          ...generatedPins.map(
            (p) => `${p.name.padEnd(18, " ")} : ${p.pin}${p.isAdmin ? "  (ADMIN)" : ""}`
          ),
          "",
        ];
        fs.writeFileSync(pinsPath, lines.join("\n"), "utf8");
      } catch {
        // Ignore write errors in read-only environments
      }
    }

    for (const team of seedData.teams) {
      const tRes = await client.query<{ id: number }>(
        `INSERT INTO teams (name, short_name, color, api_team_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (name) DO UPDATE SET short_name = EXCLUDED.short_name, color = EXCLUDED.color
         RETURNING id`,
        [team.name, team.shortName, team.color, team.apiTeamId]
      );
      const teamId = tRes.rows[0].id;
      for (const sp of team.initialSquad) {
        await client.query(
          `INSERT INTO squad_players (team_id, name) VALUES ($1, $2) ON CONFLICT (team_id, name) DO NOTHING`,
          [teamId, sp]
        );
      }
    }

    await client.query(
      `INSERT INTO app_settings (key, value) VALUES ('seeded_v1', $1) ON CONFLICT (key) DO NOTHING`,
      [new Date().toISOString()]
    );
  }

  // 2. Idempotent WK1..WK19 spreadsheet import (runs on fresh DBs and upgrades earlier DBs)
  const wk19Check = await client.query<{ value: string }>(
    `SELECT value FROM app_settings WHERE key = 'seeded_wk19_v1'`
  );
  if (wk19Check.rows.length > 0) {
    return;
  }

  const playersRes = await client.query<{ id: number; name: string }>(
    `SELECT id, name FROM players`
  );
  const playerIdMap = new Map<string, number>();
  for (const row of playersRes.rows) {
    playerIdMap.set(row.name, row.id);
  }

  for (const wk of seedData.weeks) {
    const weekNumber = wk.weekNumber;
    const isHistorical = weekNumber <= 14;
    const allHaveScores =
      wk.fixtures.length > 0 &&
      wk.fixtures.every((fx) => Boolean(fx.actualScore && fx.actualScore.trim().length > 0));
    const isLocked = allHaveScores || weekNumber <= 18;
    const isCompleted = allHaveScores;
    const deadlineAt = (wk as { deadlineAt?: string | null }).deadlineAt || null;

    await client.query(
      `INSERT INTO gameweeks (week_number, season, deadline_at, is_locked, is_completed)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (week_number) DO UPDATE SET
         deadline_at = COALESCE(EXCLUDED.deadline_at, gameweeks.deadline_at),
         is_locked = EXCLUDED.is_locked,
         is_completed = EXCLUDED.is_completed`,
      [weekNumber, seedData.season, deadlineAt, isLocked, isCompleted]
    );

    const fixtureIdsByIndex = new Map<number, number>();
    for (const fx of wk.fixtures) {
      const hasScore = Boolean(fx.actualScore && fx.actualScore.trim().length > 0);
      const status = hasScore ? "FT" : "NS";
      const fxKickoff = (fx as { kickoffAt?: string | null }).kickoffAt || null;
      const fxOwnGoals = (fx as { ownGoals?: string[] }).ownGoals || [];

      const fxRes = await client.query<{ id: number }>(
        `INSERT INTO fixtures (
           week_number, match_index, home_team, away_team, kickoff_at,
           status, actual_score, actual_scorers, own_goals, result_source
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, 'seed')
         ON CONFLICT (week_number, match_index) DO UPDATE SET
           home_team = EXCLUDED.home_team,
           away_team = EXCLUDED.away_team,
           kickoff_at = COALESCE(EXCLUDED.kickoff_at, fixtures.kickoff_at),
           status = EXCLUDED.status,
           actual_score = EXCLUDED.actual_score,
           actual_scorers = EXCLUDED.actual_scorers,
           own_goals = EXCLUDED.own_goals,
           result_source = 'seed'
         RETURNING id`,
        [
          weekNumber,
          fx.matchIndex,
          fx.homeTeam,
          fx.awayTeam,
          fxKickoff,
          status,
          fx.actualScore || "",
          JSON.stringify(fx.actualScorers || []),
          JSON.stringify(fxOwnGoals),
        ]
      );
      fixtureIdsByIndex.set(fx.matchIndex, fxRes.rows[0].id);
    }

    const predsByPlayer = wk.predictions as Record<
      string,
      Array<{
        matchIndex: number;
        predictedScore: string;
        predictedScorer: string;
        sheetPoints: number | null;
      }>
    >;

    const nowIso = new Date().toISOString();
    for (const [playerName, preds] of Object.entries(predsByPlayer)) {
      const playerId = playerIdMap.get(playerName);
      if (!playerId) continue;

      const hasAnyPick = preds.some(
        (p) => Boolean(p.predictedScore?.trim()) || Boolean(p.predictedScorer?.trim())
      );

      // For open upcoming weeks (e.g. WK19), leave unsubmitted players clean so they can submit picks
      if (!hasAnyPick && !isLocked) {
        continue;
      }

      for (const p of preds) {
        const fixtureId = fixtureIdsByIndex.get(p.matchIndex);
        if (!fixtureId) continue;
        // Preserve WK1..WK14 static/manual sheet points; compute WK15+ dynamically
        const overridePoints = isHistorical ? p.sheetPoints : null;

        await client.query(
          `INSERT INTO predictions (fixture_id, player_id, predicted_score, predicted_scorer, override_points, submitted_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (fixture_id, player_id) DO UPDATE SET
             predicted_score = EXCLUDED.predicted_score,
             predicted_scorer = EXCLUDED.predicted_scorer,
             override_points = EXCLUDED.override_points,
             submitted_at = COALESCE(predictions.submitted_at, EXCLUDED.submitted_at)`,
          [
            fixtureId,
            playerId,
            p.predictedScore || "",
            p.predictedScorer || "",
            overridePoints,
            hasAnyPick || isLocked ? nowIso : null,
          ]
        );
      }

      if (hasAnyPick) {
        await client.query(
          `INSERT INTO week_submissions (week_number, player_id)
           VALUES ($1, $2)
           ON CONFLICT (week_number, player_id) DO NOTHING`,
          [weekNumber, playerId]
        );
      }
    }
  }

  await client.query(
    `INSERT INTO app_settings (key, value) VALUES ('seeded_wk19_v1', $1) ON CONFLICT (key) DO NOTHING`,
    [new Date().toISOString()]
  );
}

export async function getDb(): Promise<DbClient> {
  const state = globalForDb.__ladsbetDb!;
  if (state.client) return state.client;
  if (!state.initPromise) {
    state.initPromise = (async () => {
      const client = await createRawClient();
      await initAndSeed(client);
      state.client = client;
      return client;
    })();
  }
  return state.initPromise;
}

export async function getSessionSecret(): Promise<string> {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const state = globalForDb.__ladsbetDb!;
  if (state.sessionSecret) return state.sessionSecret;
  const db = await getDb();
  const res = await db.query<{ value: string }>(
    `SELECT value FROM app_settings WHERE key = 'session_secret'`
  );
  const secret = res.rows[0]?.value || "ladsbet-fallback-secret-change-in-prod";
  state.sessionSecret = secret;
  return secret;
}

export function isGameweekLocked(gw: {
  is_locked: boolean;
  is_completed: boolean;
  deadline_at: string | Date | null;
}): boolean {
  if (gw.is_locked || gw.is_completed) return true;
  if (gw.deadline_at) {
    const deadlineMs = new Date(gw.deadline_at).getTime();
    if (!Number.isNaN(deadlineMs) && Date.now() >= deadlineMs) {
      return true;
    }
  }
  return false;
}
