import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import seedData from "@/data/seed-season-2627.json";
import { isStrongPin, generateSecurePin, hashPin } from "@/lib/auth";

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
}

export interface DbClient {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
}

interface Database extends DbClient {
  close(): Promise<void>;
  transaction<T>(work: (db: DbClient) => Promise<T>): Promise<T>;
}

interface GlobalDbState {
  client?: Database;
  initPromise?: Promise<Database>;
  sessionSecret?: string;
}

const globalForDb = globalThis as unknown as { __ladsbetDb?: GlobalDbState };
if (!globalForDb.__ladsbetDb) {
  globalForDb.__ladsbetDb = {};
}

async function createRawClient(): Promise<Database> {
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl && (databaseUrl.startsWith("postgres://") || databaseUrl.startsWith("postgresql://"))) {
    const { Pool } = await import("pg");
    const url = new URL(databaseUrl);
    const remote = !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (remote) url.searchParams.set("sslmode", "verify-full");
    const pool = new Pool({
      connectionString: url.toString(),
      max: 5,
      connectionTimeoutMillis: 8000,
    });
    return {
      close: () => pool.end(),
      async transaction(work) {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const result = await work(client as unknown as DbClient);
          await client.query("COMMIT");
          return result;
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        } finally {
          client.release();
        }
      },
      async query<T = Record<string, unknown>>(sql: string, params?: unknown[]) {
        const res = await pool.query(sql, params);
        return { rows: res.rows as T[] };
      },
    };
  }

  if (process.env.K_SERVICE || process.env.VERCEL) {
    throw new Error(
      "DATABASE_URL is not configured. Set your Neon or Supabase PostgreSQL connection string in Cloud Run environment variables.",
    );
  }

  // Local embedded PostgreSQL (PGlite) for zero-config local dev & testing
  const { PGlite } = await import("@electric-sql/pglite");
  const dataDir = path.join(process.cwd(), "data", "ladsbet-pg");
  fs.mkdirSync(dataDir, { recursive: true });
  const pg = new PGlite(dataDir);
  await pg.waitReady;

  return {
    close: () => pg.close(),
    transaction: (work) => pg.transaction((tx) => work(tx as DbClient)),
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
  `ALTER TABLE players ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE players ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE players ADD COLUMN IF NOT EXISTS retry_at TIMESTAMPTZ`,
  `CREATE TABLE IF NOT EXISTS league_audit (
    actor INTEGER NOT NULL, action TEXT NOT NULL, target INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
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
    UNIQUE(week_number, match_index)
  )`,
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
  `ALTER TABLE predictions ADD COLUMN IF NOT EXISTS scorer_api_id INTEGER`,
  `ALTER TABLE fixtures ADD COLUMN IF NOT EXISTS scorer_ids JSONB`,
  `ALTER TABLE fixtures ADD COLUMN IF NOT EXISTS manual_result BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE gameweeks ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 0`,
  `UPDATE gameweeks g SET is_locked = TRUE WHERE NOT is_locked AND (deadline_at <= NOW() OR is_completed OR EXISTS (SELECT 1 FROM fixtures WHERE week_number=g.week_number AND (kickoff_at<=NOW() OR actual_score<>'')))`,
];

async function initAndSeed(client: DbClient): Promise<void> {
  for (const stmt of SCHEMA_STATEMENTS) {
    await client.query(stmt);
  }

  if ((process.env.SESSION_SECRET?.length ?? 0) >= 32) {
    await client.query("DELETE FROM app_settings WHERE key='session_secret'");
  } else {
    await client.query(
      "INSERT INTO app_settings (key,value) VALUES ('session_secret',$1) ON CONFLICT DO NOTHING",
      [crypto.randomBytes(32).toString("hex")],
    );
  }
  await client.query("UPDATE players SET pin_encrypted=NULL WHERE pin_encrypted IS NOT NULL");

  // Check if already seeded
  const seededCheck = await client.query<{ value: string }>(
    `SELECT value FROM app_settings WHERE key = 'seeded_v1'`,
  );
  if (seededCheck.rows.length > 0) {
    return;
  }

  // 1. Seed players with cryptographically random, non-guessable 6-digit PINs
  const names: string[] = process.env.LEAGUE_PLAYERS_JSON
    ? JSON.parse(process.env.LEAGUE_PLAYERS_JSON)
    : seedData.players;
  if (
    !Array.isArray(names) ||
    names.length !== seedData.players.length ||
    new Set(names).size !== names.length ||
    names.some((name) => typeof name !== "string" || !name.trim())
  )
    throw new Error("Invalid player list");
  const adminPlayerName = process.env.ADMIN_PLAYER_NAME || names[0];
  const adminBootstrapPin = process.env.ADMIN_PIN;
  if (
    !names.includes(adminPlayerName) ||
    (process.env.NODE_ENV === "production" && !adminBootstrapPin) ||
    (adminBootstrapPin && !isStrongPin(adminBootstrapPin))
  ) {
    throw new Error("Configure a valid initial administrator and strong ADMIN_PIN");
  }
  const generatedPins: Array<{ name: string; pin: string; isAdmin: boolean }> = [];
  const playerIdMap = new Map<string, number>();

  for (const [index, playerName] of names.entries()) {
    const isAdmin = playerName === adminPlayerName;
    const pin =
      isAdmin && adminBootstrapPin && /^\d{6}$/.test(adminBootstrapPin)
        ? adminBootstrapPin
        : generateSecurePin();
    const pinHash = hashPin(pin);

    const res = await client.query<{ id: number }>(
      `INSERT INTO players (name, pin_hash, pin_encrypted, is_admin)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (name) DO UPDATE SET is_admin = EXCLUDED.is_admin, pin_encrypted = COALESCE(players.pin_encrypted, EXCLUDED.pin_encrypted)
       RETURNING id`,
      [playerName, pinHash, null, isAdmin],
    );
    playerIdMap.set(seedData.players[index], res.rows[0].id);
    generatedPins.push({ name: playerName, pin, isAdmin });
  }

  // Save initial PINs locally in non-production (gitignored data/ folder) so the owner can distribute or test them
  if (process.env.NODE_ENV !== "production" && !process.env.DATABASE_URL) {
    try {
      const pinsPath = path.join(process.cwd(), "data", "initial-pins.txt");
      fs.mkdirSync(path.dirname(pinsPath), { recursive: true });
      const lines = [
        "# Ladsbet 26/27 — Initial Generated 6-Digit PINs (DO NOT COMMIT)",
        "# Regenerate any player's PIN anytime inside the Admin panel.",
        "",
        ...generatedPins.map((p) => `${p.name.padEnd(18, " ")} : ${p.pin}${p.isAdmin ? "  (ADMIN)" : ""}`),
        "",
      ];
      fs.writeFileSync(pinsPath, lines.join("\n"), { mode: 0o600 });
    } catch {
      // Ignore write errors in read-only environments
    }
  }

  // 2. Seed teams and initial squad players
  for (const team of seedData.teams) {
    const tRes = await client.query<{ id: number }>(
      `INSERT INTO teams (name, short_name, color, api_team_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (name) DO UPDATE SET short_name = EXCLUDED.short_name, color = EXCLUDED.color
       RETURNING id`,
      [team.name, team.shortName, team.color, team.apiTeamId],
    );
    const teamId = tRes.rows[0].id;
    for (const sp of team.initialSquad) {
      await client.query(
        `INSERT INTO squad_players (team_id, name) VALUES ($1, $2) ON CONFLICT (team_id, name) DO NOTHING`,
        [teamId, sp],
      );
    }
  }

  // 3. Seed WK1..WK16 gameweeks, fixtures, and imported predictions
  for (const wk of seedData.weeks) {
    const weekNumber = wk.weekNumber;
    const isHistorical = weekNumber <= 14;
    const isWk15 = weekNumber === 15;
    const isWk16 = weekNumber === 16;

    const isLocked = weekNumber <= 15;
    const isCompleted = isHistorical;
    // Set WK16 deadline to Saturday Dec 19, 2026 12:30 UTC (editable in Admin)
    const deadlineAt = isWk16 ? "2026-12-19T12:30:00.000Z" : null;

    await client.query(
      `INSERT INTO gameweeks (week_number, season, deadline_at, is_locked, is_completed)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (week_number) DO NOTHING`,
      [weekNumber, seedData.season, deadlineAt, isLocked, isCompleted],
    );

    const fixtureIdsByIndex = new Map<number, number>();
    for (const fx of wk.fixtures) {
      const hasScore = Boolean(fx.actualScore && fx.actualScore.trim().length > 0);
      const status = hasScore ? "FT" : "NS";
      const fxRes = await client.query<{ id: number }>(
        `INSERT INTO fixtures (week_number, match_index, home_team, away_team, status, actual_score, actual_scorers)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
         ON CONFLICT (week_number, match_index) DO UPDATE SET
           home_team = EXCLUDED.home_team,
           away_team = EXCLUDED.away_team
         RETURNING id`,
        [
          weekNumber,
          fx.matchIndex,
          fx.homeTeam,
          fx.awayTeam,
          status,
          fx.actualScore || "",
          JSON.stringify(fx.actualScorers || []),
        ],
      );
      fixtureIdsByIndex.set(fx.matchIndex, fxRes.rows[0].id);
    }

    // Import predictions for WK1..WK15
    const predsByPlayer = wk.predictions as Record<
      string,
      Array<{
        matchIndex: number;
        predictedScore: string;
        predictedScorer: string;
        sheetPoints: number | null;
      }>
    >;

    for (const [playerName, preds] of Object.entries(predsByPlayer)) {
      const playerId = playerIdMap.get(playerName);
      if (!playerId) continue;

      let hasAnyPick = false;
      for (const p of preds) {
        if (p.predictedScore || p.predictedScorer) {
          hasAnyPick = true;
        }
        const fixtureId = fixtureIdsByIndex.get(p.matchIndex);
        if (!fixtureId) continue;
        // Preserve WK1..WK14 static/manual sheet points; compute WK15+ dynamically
        const overridePoints = isHistorical ? p.sheetPoints : null;

        await client.query(
          `INSERT INTO predictions (fixture_id, player_id, predicted_score, predicted_scorer, override_points, submitted_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (fixture_id, player_id) DO NOTHING`,
          [
            fixtureId,
            playerId,
            p.predictedScore || "",
            p.predictedScorer || "",
            overridePoints,
            hasAnyPick || isWk15 || isHistorical ? new Date().toISOString() : null,
          ],
        );
      }

      if (hasAnyPick && (isHistorical || isWk15)) {
        await client.query(
          `INSERT INTO week_submissions (week_number, player_id)
           VALUES ($1, $2)
           ON CONFLICT (week_number, player_id) DO NOTHING`,
          [weekNumber, playerId],
        );
      }
    }
  }

  await client.query(
    `INSERT INTO app_settings (key, value) VALUES ('seeded_v1', $1) ON CONFLICT (key) DO NOTHING`,
    [new Date().toISOString()],
  );
}

export async function getDb(): Promise<Database> {
  if (process.env.NODE_ENV === "production" && (process.env.SESSION_SECRET?.length ?? 0) < 32)
    throw new Error("SESSION_SECRET must be configured");
  const state = globalForDb.__ladsbetDb!;
  if (state.client) return state.client;
  if (!state.initPromise) {
    state.initPromise = (async () => {
      const client = await createRawClient();
      try {
        await client.transaction(async (tx) => {
          if (process.env.DATABASE_URL) await tx.query("SELECT pg_advisory_xact_lock(2627001)");
          await initAndSeed(tx);
        });
      } catch (error) {
        await client.close();
        throw error;
      }
      state.client = client;
      return client;
    })();
  }
  const pending = state.initPromise;
  try {
    return await pending;
  } catch (error) {
    if (state.initPromise === pending) state.initPromise = undefined;
    throw error;
  }
}

export async function getSessionSecret(): Promise<string> {
  if ((process.env.SESSION_SECRET?.length ?? 0) >= 32) return process.env.SESSION_SECRET!;
  if (process.env.NODE_ENV === "production" && (process.env.SESSION_SECRET?.length ?? 0) < 32)
    throw new Error("SESSION_SECRET must be configured");
  const state = globalForDb.__ladsbetDb!;
  if (state.sessionSecret) return state.sessionSecret;
  const db = await getDb();
  const res = await db.query<{ value: string }>(
    `SELECT value FROM app_settings WHERE key = 'session_secret'`,
  );
  const secret = res.rows[0]?.value;
  if (!secret) throw new Error("Missing session configuration");
  state.sessionSecret = secret;
  return secret;
}

export function isGameweekLocked(gw: {
  is_locked: boolean;
  is_completed: boolean;
  deadline_at: string | Date | null;
}): boolean {
  if (gw.is_locked || gw.is_completed || !gw.deadline_at) return true;
  if (gw.deadline_at) {
    const deadlineMs = new Date(gw.deadline_at).getTime();
    if (!Number.isNaN(deadlineMs) && Date.now() >= deadlineMs) {
      return true;
    }
  }
  return false;
}
