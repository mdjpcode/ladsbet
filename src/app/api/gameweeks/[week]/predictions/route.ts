import { NextResponse } from "next/server";
import { getDb, isGameweekLocked } from "@/lib/db";
import { requireSession } from "@/lib/route-auth";
import { NGS_VALUE, parseScore } from "@/lib/scoring";

export async function POST(request: Request, context: { params: Promise<{ week: string }> }) {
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

    const targetPlayerId = auth.user.playerId;
    if (body.targetPlayerId !== undefined && body.targetPlayerId !== targetPlayerId)
      return NextResponse.json({ error: "Only personal submissions are allowed." }, { status: 403 });
    const picks = body.picks || [];

    return await (
      await getDb()
    ).transaction(async (db) => {
      const gwRes = await db.query<{
        week_number: number;
        deadline_at: string | Date | null;
        is_locked: boolean;
        is_completed: boolean;
      }>(`SELECT * FROM gameweeks WHERE week_number = $1 FOR UPDATE`, [weekNumber]);

      if (gwRes.rows.length === 0) {
        return NextResponse.json({ error: "Gameweek not found" }, { status: 404 });
      }
      const gw = gwRes.rows[0];
      const locked = isGameweekLocked(gw);

      if (locked) {
        return NextResponse.json(
          { error: "Deadline has passed — predictions for this gameweek are locked." },
          { status: 403 },
        );
      }

      const existingSub = await db.query<{ player_id: number }>(
        `SELECT player_id FROM week_submissions WHERE week_number = $1 AND player_id = $2`,
        [weekNumber, targetPlayerId],
      );
      if (existingSub.rows.length > 0) {
        return NextResponse.json(
          {
            error:
              "Your predictions are already submitted and locked for this gameweek. Ask the league admin if an emergency edit is needed.",
          },
          { status: 403 },
        );
      }

      const fxRes = await db.query<{ id: number }>(
        `SELECT id FROM fixtures WHERE week_number = $1 ORDER BY match_index ASC`,
        [weekNumber],
      );
      const validFixtureIds = new Set(fxRes.rows.map((r) => r.id));

      if (
        !Array.isArray(picks) ||
        !picks.length ||
        picks.length !== validFixtureIds.size ||
        new Set(picks.map((p) => p?.fixtureId)).size !== picks.length
      ) {
        return NextResponse.json(
          { error: `Please complete all ${validFixtureIds.size} matches before submitting.` },
          { status: 400 },
        );
      }

      const { rows } = await db.query<{ id: number; name: string; api_player_id: number | null }>(
        `SELECT f.id, sp.name,sp.api_player_id FROM fixtures f
      JOIN teams t ON t.name IN (f.home_team, f.away_team)
      JOIN squad_players sp ON sp.team_id=t.id WHERE f.week_number=$1`,
        [weekNumber],
      );
      for (const pick of picks) {
        if (
          !pick ||
          !validFixtureIds.has(pick.fixtureId) ||
          typeof pick.predictedScore !== "string" ||
          typeof pick.predictedScorer !== "string"
        ) {
          return NextResponse.json({ error: "Invalid fixture in submission." }, { status: 400 });
        }
        const parsed = parseScore(pick.predictedScore);
        if (!parsed || parsed.home < 0 || parsed.away < 0 || parsed.home > 15 || parsed.away > 15) {
          return NextResponse.json(
            { error: "Every match needs a valid score (e.g. 2-1 or 0-0)." },
            { status: 400 },
          );
        }
        const cleanScorer = (pick.predictedScorer || "").trim();
        if (parsed.home === 0 && parsed.away === 0) pick.predictedScorer = NGS_VALUE;
        else if (
          cleanScorer !== NGS_VALUE &&
          rows.filter((r) => r.id === pick.fixtureId && r.name === cleanScorer).length !== 1
        )
          return NextResponse.json({ error: "Choose a scorer from the match squads." }, { status: 400 });
      }
      const open = await db.query(
        `SELECT 1 FROM gameweeks WHERE week_number=$1
      AND deadline_at > clock_timestamp() AND NOT EXISTS (SELECT 1 FROM fixtures WHERE week_number=$1
      AND (kickoff_at<=clock_timestamp() OR actual_score<>''))`,
        [weekNumber],
      );
      if (!open.rows.length) return NextResponse.json({ error: "Gameweek closed." }, { status: 403 });

      const now = new Date().toISOString();
      for (const pick of picks) {
        const parsed = parseScore(pick.predictedScore)!;
        const normalizedScore = `${parsed.home}-${parsed.away}`;
        const normalizedScorer = (pick.predictedScorer || NGS_VALUE).trim();

        await db.query(
          `INSERT INTO predictions (fixture_id, player_id, predicted_score, predicted_scorer, submitted_at,scorer_api_id)
         VALUES ($1, $2, $3, $4, $5,$6)
         ON CONFLICT (fixture_id, player_id) DO UPDATE SET
           predicted_score = EXCLUDED.predicted_score,
           predicted_scorer = EXCLUDED.predicted_scorer,scorer_api_id=EXCLUDED.scorer_api_id,
           submitted_at = EXCLUDED.submitted_at`,
          [
            Number(pick.fixtureId),
            targetPlayerId,
            normalizedScore,
            normalizedScorer,
            now,
            rows.find((r) => r.id === pick.fixtureId && r.name === normalizedScorer)?.api_player_id ?? null,
          ],
        );
      }

      await db.query(
        `INSERT INTO week_submissions (week_number, player_id, submitted_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (week_number, player_id) DO UPDATE SET submitted_at = EXCLUDED.submitted_at`,
        [weekNumber, targetPlayerId, now],
      );

      return NextResponse.json({ ok: true, submittedAt: now });
    });
  } catch (err) {
    console.error(`POST /api/gameweeks/${weekNumber}/predictions error:`, err);
    return NextResponse.json({ error: "Failed to save predictions" }, { status: 500 });
  }
}
