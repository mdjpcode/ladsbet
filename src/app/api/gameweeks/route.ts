import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getGameweekList, getTeamsAndSquads } from "@/lib/league-data";
import { requireAdmin, requireSession } from "@/lib/route-auth";
import { fetchRoundFixturesFromApi } from "@/lib/api-football";

export async function GET() {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const [gameweeks, teamsData] = await Promise.all([getGameweekList(), getTeamsAndSquads()]);
    return NextResponse.json({
      gameweeks,
      footballEnabled: Boolean(process.env.API_FOOTBALL_KEY?.trim()),
      teams: teamsData.teams,
      squadsByTeam: teamsData.squadsByTeam,
      squadsLastRefreshedAt: teamsData.squadsLastRefreshedAt,
    });
  } catch (err) {
    console.error("GET /api/gameweeks error:", err);
    return NextResponse.json({ error: "Failed to load gameweeks" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;

  try {
    const body = (await request.json()) as {
      weekNumber?: number;
      deadlineAt?: string | null;
      importFromApi?: boolean;
      fixtures?: Array<{
        homeTeam: string;
        awayTeam: string;
        apiFixtureId?: number;
        kickoffAt?: string | null;
      }>;
    };

    const weekNumber = Number(body.weekNumber);
    if (!Number.isInteger(weekNumber) || weekNumber < 1 || weekNumber > 38) {
      return NextResponse.json({ error: "Week number must be between 1 and 38." }, { status: 400 });
    }

    if (
      !body ||
      (body.fixtures !== undefined && !Array.isArray(body.fixtures)) ||
      body.fixtures?.some((f) => !f || typeof f.homeTeam !== "string" || typeof f.awayTeam !== "string")
    )
      return NextResponse.json({ error: "Invalid fixtures" }, { status: 400 });
    let fixtureList = body.fixtures || [];
    let deadlineAt = body.deadlineAt || null;

    if (body.importFromApi) {
      const apiRes = await fetchRoundFixturesFromApi(weekNumber);
      if (apiRes.fixtures.length === 0) {
        return NextResponse.json(
          { error: `No API-Football fixtures returned for Regular Season - ${weekNumber}.` },
          { status: 404 },
        );
      }
      fixtureList = apiRes.fixtures;
      if (!deadlineAt && apiRes.earliestKickoff) {
        deadlineAt = apiRes.earliestKickoff;
      }
    }

    if (fixtureList.length === 0) {
      return NextResponse.json(
        { error: "Provide at least one fixture or import from API-Football." },
        { status: 400 },
      );
    }

    const clubs = fixtureList.flatMap((f) => [f?.homeTeam, f?.awayTeam]);
    const deadline = Date.parse(deadlineAt || "");
    const times = fixtureList.filter((f) => f.kickoffAt).map((f) => Date.parse(f.kickoffAt!));
    if (
      fixtureList.length !== 10 ||
      new Set(clubs).size !== 20 ||
      !Number.isFinite(deadline) ||
      times.some((t) => !Number.isFinite(t) || t < deadline)
    )
      return NextResponse.json(
        { error: "Select 20 different clubs and a deadline no later than first kickoff." },
        { status: 400 },
      );
    const conflict = await (
      await getDb()
    ).transaction(async (db) => {
      const teams = await db.query<{ name: string }>("SELECT name FROM teams");
      if (clubs.some((c) => !teams.rows.some((t) => t.name === c))) return "Unknown club";
      const inserted = await db.query(
        `INSERT INTO gameweeks (week_number,season,deadline_at)
         VALUES ($1,2026,$2) ON CONFLICT DO NOTHING RETURNING week_number`,
        [weekNumber, deadlineAt],
      );
      if (!inserted.rows.length) return "Week already exists. Existing matches are protected.";
      for (const [i, fx] of fixtureList.entries()) {
        await db.query(
          `INSERT INTO fixtures (week_number,match_index,home_team,away_team,kickoff_at,api_fixture_id)
          VALUES ($1,$2,$3,$4,$5,$6)`,
          [
            weekNumber,
            i,
            fx.homeTeam,
            fx.awayTeam,
            fx.kickoffAt || null,
            body.importFromApi ? fx.apiFixtureId : null,
          ],
        );
      }
      return null;
    });
    if (conflict) return NextResponse.json({ error: conflict }, { status: 409 });
    return NextResponse.json({ ok: true, weekNumber, count: fixtureList.length });
  } catch (err) {
    console.error("POST /api/gameweeks error:", err);
    return NextResponse.json({ error: "Failed to create gameweek" }, { status: 500 });
  }
}
