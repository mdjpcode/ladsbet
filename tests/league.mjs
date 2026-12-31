import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { scorePrediction, parseScore, didScorerHit } from "../src/lib/scoring.ts";
import seed from "../src/data/seed-season-2627.json" with { type: "json" };

test("scoring matrix and imported names", () => {
  for (let x = 0; x <= 5; x++)
    for (let y = 0; y <= 5; y++)
      for (let a = 0; a <= 5; a++)
        for (let b = 0; b <= 5; b++) {
          const base = a === x && b === y ? 5 : Math.sign(a - b) === Math.sign(x - y) ? 2 : 0;
          for (const [name, events, bonus] of [
            ["B", a + b ? ["B"] : [], a + b ? 1 : 0],
            ["B", a + b ? ["A"] : [], 0],
            ["NGS", a + b ? ["A"] : [], a + b ? 0 : 1],
          ])
            assert.equal(
              scorePrediction({
                predictedScore: x + "-" + y,
                actualScore: a + "-" + b,
                predictedScorer: name,
                actualScorers: events,
              }).points,
              base + bonus,
            );
        }
  const pick = {
    predictedScore: "2-0",
    predictedScorer: "Smith",
    actualScore: "1-0",
    actualScorers: ["Smith"],
    scorerId: 7,
  };
  assert.equal(scorePrediction({ ...pick, actualIds: [8] }).points, 2);
  assert.equal(scorePrediction({ ...pick, actualIds: [7] }).points, 3);
  assert.deepEqual(parseScore("1–2"), { home: 1, away: 2 });
  assert.equal(didScorerHit("Alex Smith", "1-0", ["Andrew Smith"]), false);
  assert.equal(didScorerHit("NGS", "0-0", ["Smith (OG)"]), true);
});
test("standalone league lifecycle", { timeout: 120000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "league-test-"));

  await cp(".next/standalone", dir, { recursive: true, filter: (p) => !p.endsWith("standalone/data") });
  const port = 39572;
  const pin = "482795";
  const proc = spawn(
    process.execPath,
    ["--import", join(process.cwd(), "tests/football-stub.mjs"), "server.js"],
    {
      cwd: dir,
      stdio: "inherit",
      env: {
        ...(process.env.GITHUB_ACTIONS === "true" && process.env.LEAGUE_CI_POSTGRES === "1"
          ? { DATABASE_URL: "postgresql://postgres:ephemeral-test@127.0.0.1:5432/league_test" }
          : {}),
        PORT: String(port),
        HOSTNAME: "127.0.0.1",
        SESSION_SECRET: randomBytes(32).toString("hex"),
        ADMIN_PIN: pin,
        API_FOOTBALL_KEY: "test-only",
        NODE_ENV: "production",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
  );
  t.after(async () => {
    if (proc.exitCode === null) {
      const done = once(proc, "exit");
      proc.kill();
      await done;
    }
    await rm(dir, { recursive: true, force: true });
  });
  const url = "http://127.0.0.1:" + port + "/api/";
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(url + "health")).ok) break;
    } catch {}
    await delay(100);
  }
  async function call(path, cookie = "", body, status = 200, method = body ? "POST" : "GET") {
    const res = await fetch(url + path, {
      method,
      headers: { cookie, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, status, path);
    return path === "auth/login" ? res.headers.get("set-cookie").split(";")[0] : res.json();
  }
  const { players } = await call("auth/me");
  assert.equal(players.length, 10);
  await call("ready");
  const [first, second] = players;
  const login = (p, pin) => call("auth/login", "", { playerId: p.id, pin });
  const admin = await login(first, pin);
  const reset = () => call("admin/pins", admin, { action: "regenerate_one", playerId: second.id });
  const player = await login(second, (await reset()).pin);
  await call("cron/sync", "", undefined, 503);
  const table = await call("standings", player);
  assert.equal(
    table.standings.reduce(
      (n, r) =>
        n +
        Object.values(r.weekPoints)
          .slice(0, 14)
          .reduce((a, b) => a + b, 0),
      0,
    ),
    2039,
  );
  const path = "gameweeks/17";
  const round = {
    weekNumber: 17,
    deadlineAt: new Date(Date.now() + 3600000).toISOString(),
    fixtures: seed.weeks[15].fixtures,
  };
  await call("gameweeks", admin, { ...round, deadlineAt: null }, 400);
  await call("gameweeks", admin, round);
  await call("gameweeks", admin, { ...round, fixtures: [...round.fixtures].reverse() }, 409);
  const week = await call(path, player);
  const picks = week.fixtures.map((f) => ({
    fixtureId: f.id,
    predictedScore: "0-0",
    predictedScorer: "NGS",
  }));
  const submit = (cookie, picks, status) => call(path + "/predictions", cookie, { picks }, status);
  await submit(player, Array(10).fill(picks[0]), 400);
  assert.equal((await call(path, player)).mySubmitted, false);
  const concurrent = await Promise.all(
    [1, 2].map(() =>
      fetch(url + path + "/predictions", {
        method: "POST",
        headers: { cookie: player, "Content-Type": "application/json" },
        body: JSON.stringify({ picks }),
      }),
    ),
  );
  assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 403]);
  assert.equal((await call(path, admin)).allPredictions, null);
  await call("admin/pins", admin, { action: "unlock_submission", weekNumber: 17, playerId: second.id });
  await submit(player, picks, 200);
  const patch = (body, status = 200) => call(path, admin, body, status, "PATCH");
  await patch({ revision: 0, isLocked: true });
  await submit(admin, picks, 403);
  const fx = week.fixtures.map((f) => ({ id: f.id, status: "FT", actualScore: "0-0", actualScorers: [] }));
  await patch({ revision: 1, fixtures: [{ ...fx[0], status: "LIVE" }] }, 400);
  await patch({ revision: 1, fixtures: [fx[0], { ...fx[1], actualScore: "bad" }] }, 400);
  assert.equal((await call(path, player)).fixtures[0].actualScore, "");
  await patch({ revision: 1, fixtures: fx, isCompleted: true });
  await patch({ revision: 1, fixtures: fx }, 409);
  assert.equal((await call(path, admin)).standings[0].points, 60);
  const sync = () => call("admin/sync", admin, { weekNumber: 16 });
  assert.equal((await sync()).updatedCount, 0);
  assert.equal((await call("gameweeks/16", player)).fixtures[0].actualScore, "");
  assert.equal((await sync()).updatedCount, 10);
  assert.equal((await sync()).updatedCount, 0);
  assert.equal((await call("gameweeks/16", player)).fixtures[0].actualScore, "0-0");
  await reset();
  await call("standings", player, undefined, 401);
});
