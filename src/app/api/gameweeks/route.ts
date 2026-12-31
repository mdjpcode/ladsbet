import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { fetchFixturesWithGemini } from "@/lib/gemini-football";
import { getGameweekList, getTeamsAndSquads } from "@/lib/league-data";
import { requireAdmin, requireSession } from "@/lib/route-auth";
import { DEFAULT_SEASON } from "@/lib/teams";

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
      importWithGemini?: boolean;
      fixtures?: Array<{ homeTeam: string; awayTeam: string; kickoffAt?: string | null }>;
    };

    const weekNumber = Number(body.weekNumber);
    if (!Number.isInteger(weekNumber) || weekNumber < 1 || weekNumber > 38) {
      return NextResponse.json({ error: "Week number must be between 1 and 38." }, { status: 400 });
    }

    let fixtureList = (body.fixtures || []).filter(
      (f) => f.homeTeam?.trim() && f.awayTeam?.trim()
    );
    let deadlineAt = body.deadlineAt || null;

    if (body.importWithGemini) {
      const { teams } = await getTeamsAndSquads();
      const aiRes = await fetchFixturesWithGemini({
        weekNumber,
        season: DEFAULT_SEASON,
        knownTeams: teams.map((t) => t.name),
      });
      if (aiRes.fixtures.length === 0) {
        return NextResponse.json(
          { error: `Gemini did not find fixtures for Matchweek ${weekNumber}.` },
          { status: 404 }
        );
      }
      fixtureList = aiRes.fixtures;
      if (!deadlineAt && aiRes.earliestKickoff) {
        deadlineAt = aiRes.earliestKickoff;
      }
    }

    if (fixtureList.length === 0) {
      return NextResponse.json(
        { error: "Provide at least one fixture or populate with Gemini first." },
        { status: 400 }
      );
    }

    // If no explicit deadline was given, derive from earliest fixture kickoff
    if (!deadlineAt) {
      const kickoffs = fixtureList
        .map((f) => f.kickoffAt)
        .filter((k): k is string => Boolean(k))
        .sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
      deadlineAt = kickoffs[0] || null;
    }

    const db = await getDb();
    await db.query(
      `INSERT INTO gameweeks (week_number, season, deadline_at, is_locked, is_completed)
       VALUES ($1, $2, $3, FALSE, FALSE)
       ON CONFLICT (week_number) DO UPDATE SET deadline_at = COALESCE($3, gameweeks.deadline_at)`,
      [weekNumber, DEFAULT_SEASON, deadlineAt]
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

    // Remove trailing stale fixtures (e.g. blank gameweek < 10) only if no predictions exist on them
    await db.query(
      `DELETE FROM fixtures f
       WHERE f.week_number = $1
         AND f.match_index >= $2
         AND NOT EXISTS (SELECT 1 FROM predictions p WHERE p.fixture_id = f.id)`,
      [weekNumber, fixtureList.length]
    );

    return NextResponse.json({ ok: true, weekNumber, count: fixtureList.length });
  } catch (err) {
    console.error("POST /api/gameweeks error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create gameweek" },
      { status: 500 }
    );
  }
}
