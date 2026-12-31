import { NextResponse } from "next/server";
import { getDb, isGameweekLocked } from "@/lib/db";
import { requireSession } from "@/lib/route-auth";
import { NGS_VALUE, parseScore } from "@/lib/scoring";

export async function POST(
  request: Request,
  context: { params: Promise<{ week: string }> }
) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  const { week } = await context.params;
  const weekNumber = Number(week);
  if (!Number.isInteger(weekNumber)) {
    return NextResponse.json({ error: "Invalid week number" }, { status: 400 });
  }

  try {
    const body = (await request.json()) as {
      targetPlayerId?: number;
      picks?: Array<{
        fixtureId: number;
        predictedScore: string;
        predictedScorer: string;
      }>;
    };

    const isAdminOverride =
      auth.user.isAdmin &&
      body.targetPlayerId !== undefined &&
      Number(body.targetPlayerId) !== auth.user.playerId;

    const targetPlayerId = isAdminOverride ? Number(body.targetPlayerId) : auth.user.playerId;
    const picks = body.picks || [];

    const db = await getDb();
    const gwRes = await db.query<{
      week_number: number;
      deadline_at: string | Date | null;
      is_locked: boolean;
      is_completed: boolean;
    }>(`SELECT * FROM gameweeks WHERE week_number = $1`, [weekNumber]);

    if (gwRes.rows.length === 0) {
      return NextResponse.json({ error: "Gameweek not found" }, { status: 404 });
    }
    const gw = gwRes.rows[0];
    const locked = isGameweekLocked(gw);

    if (locked && !auth.user.isAdmin) {
      return NextResponse.json(
        { error: "Deadline has passed — predictions for this gameweek are locked." },
        { status: 403 }
      );
    }

    const existingSub = await db.query<{ player_id: number }>(
      `SELECT player_id FROM week_submissions WHERE week_number = $1 AND player_id = $2`,
      [weekNumber, targetPlayerId]
    );
    if (existingSub.rows.length > 0 && !auth.user.isAdmin) {
      return NextResponse.json(
        {
          error:
            "Your predictions are already submitted and locked for this gameweek. Ask the league admin if an emergency edit is needed.",
        },
        { status: 403 }
      );
    }

    const fxRes = await db.query<{ id: number }>(
      `SELECT id FROM fixtures WHERE week_number = $1 ORDER BY match_index ASC`,
      [weekNumber]
    );
    const validFixtureIds = new Set(fxRes.rows.map((r) => r.id));

    if (picks.length !== validFixtureIds.size) {
      return NextResponse.json(
        { error: `Please complete all ${validFixtureIds.size} matches before submitting.` },
        { status: 400 }
      );
    }

    for (const pick of picks) {
      if (!validFixtureIds.has(Number(pick.fixtureId))) {
        return NextResponse.json({ error: "Invalid fixture in submission." }, { status: 400 });
      }
      const parsed = parseScore(pick.predictedScore);
      if (!parsed || parsed.home < 0 || parsed.away < 0 || parsed.home > 15 || parsed.away > 15) {
        return NextResponse.json(
          { error: "Every match needs a valid score (e.g. 2-1 or 0-0)." },
          { status: 400 }
        );
      }
      const cleanScorer = (pick.predictedScorer || "").trim();
      if (!cleanScorer) {
        if (parsed.home === 0 && parsed.away === 0) {
          pick.predictedScorer = NGS_VALUE;
        } else {
          return NextResponse.json(
            { error: "Select a goalscorer (or NGS for 0-0 matches) for every fixture." },
            { status: 400 }
          );
        }
      }
    }

    const now = new Date().toISOString();
    for (const pick of picks) {
      const parsed = parseScore(pick.predictedScore)!;
      const normalizedScore = `${parsed.home}-${parsed.away}`;
      const normalizedScorer = (pick.predictedScorer || NGS_VALUE).trim();

      await db.query(
        `INSERT INTO predictions (fixture_id, player_id, predicted_score, predicted_scorer, submitted_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (fixture_id, player_id) DO UPDATE SET
           predicted_score = EXCLUDED.predicted_score,
           predicted_scorer = EXCLUDED.predicted_scorer,
           submitted_at = EXCLUDED.submitted_at`,
        [Number(pick.fixtureId), targetPlayerId, normalizedScore, normalizedScorer, now]
      );
    }

    await db.query(
      `INSERT INTO week_submissions (week_number, player_id, submitted_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (week_number, player_id) DO UPDATE SET submitted_at = EXCLUDED.submitted_at`,
      [weekNumber, targetPlayerId, now]
    );

    return NextResponse.json({ ok: true, submittedAt: now });
  } catch (err) {
    console.error(`POST /api/gameweeks/${weekNumber}/predictions error:`, err);
    return NextResponse.json({ error: "Failed to save predictions" }, { status: 500 });
  }
}
