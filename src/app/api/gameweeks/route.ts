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
      fixtures?: Array<{ homeTeam: string; awayTeam: string; kickoffAt?: string | null }>;
    };

    const weekNumber = Number(body.weekNumber);
    if (!Number.isInteger(weekNumber) || weekNumber < 1 || weekNumber > 38) {
      return NextResponse.json({ error: "Week number must be between 1 and 38." }, { status: 400 });
    }

    let fixtureList = body.fixtures || [];
    let deadlineAt = body.deadlineAt || null;

    if (body.importFromApi) {
      const apiRes = await fetchRoundFixturesFromApi(weekNumber);
      if (apiRes.fixtures.length === 0) {
        return NextResponse.json(
          { error: `No API-Football fixtures returned for Regular Season - ${weekNumber}.` },
          { status: 404 }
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
        { status: 400 }
      );
    }

    const db = await getDb();
    await db.query(
      `INSERT INTO gameweeks (week_number, season, deadline_at, is_locked, is_completed)
       VALUES ($1, 2026, $2, FALSE, FALSE)
       ON CONFLICT (week_number) DO UPDATE SET deadline_at = COALESCE($2, gameweeks.deadline_at)`,
      [weekNumber, deadlineAt]
    );

    for (let i = 0; i < fixtureList.length; i++) {
      const fx = fixtureList[i];
      await db.query(
        `INSERT INTO fixtures (week_number, match_index, home_team, away_team, kickoff_at, status)
         VALUES ($1, $2, $3, $4, $5, 'NS')
         ON CONFLICT (week_number, match_index) DO UPDATE SET
           home_team = EXCLUDED.home_team,
           away_team = EXCLUDED.away_team,
           kickoff_at = COALESCE(EXCLUDED.kickoff_at, fixtures.kickoff_at)`,
        [weekNumber, i, fx.homeTeam.trim(), fx.awayTeam.trim(), fx.kickoffAt || null]
      );
    }

    return NextResponse.json({ ok: true, weekNumber, count: fixtureList.length });
  } catch (err) {
    console.error("POST /api/gameweeks error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create gameweek" },
      { status: 500 }
    );
  }
}
