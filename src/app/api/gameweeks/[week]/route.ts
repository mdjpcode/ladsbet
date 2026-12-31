import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getGameweekDetail } from "@/lib/league-data";
import { requireAdmin, requireSession } from "@/lib/route-auth";
import { parseScore } from "@/lib/scoring";

export async function GET(
  _request: Request,
  context: { params: Promise<{ week: string }> }
) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  const { week } = await context.params;
  const weekNumber = Number(week);
  if (!Number.isInteger(weekNumber) || weekNumber < 1 || weekNumber > 38) {
    return NextResponse.json({ error: "Invalid week number" }, { status: 400 });
  }

  try {
    const detail = await getGameweekDetail(weekNumber, auth.user);
    if (!detail) {
      return NextResponse.json({ error: `Gameweek ${weekNumber} not found` }, { status: 404 });
    }
    return NextResponse.json(detail);
  } catch (err) {
    console.error(`GET /api/gameweeks/${weekNumber} error:`, err);
    return NextResponse.json({ error: "Failed to load gameweek" }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ week: string }> }
) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;

  const { week } = await context.params;
  const weekNumber = Number(week);
  if (!Number.isInteger(weekNumber)) {
    return NextResponse.json({ error: "Invalid week number" }, { status: 400 });
  }

  try {
    const body = (await request.json()) as {
      deadlineAt?: string | null;
      isLocked?: boolean;
      isCompleted?: boolean;
      fixtures?: Array<{
        id: number;
        homeTeam?: string;
        awayTeam?: string;
        actualScore?: string;
        actualScorers?: string[];
        status?: string;
      }>;
    };

    const db = await getDb();

    if (
      body.deadlineAt !== undefined ||
      body.isLocked !== undefined ||
      body.isCompleted !== undefined
    ) {
      await db.query(
        `UPDATE gameweeks
         SET deadline_at = CASE WHEN $2::boolean THEN $3::timestamptz ELSE deadline_at END,
             is_locked = COALESCE($4, is_locked),
             is_completed = COALESCE($5, is_completed)
         WHERE week_number = $1`,
        [
          weekNumber,
          body.deadlineAt !== undefined,
          body.deadlineAt || null,
          body.isLocked ?? null,
          body.isCompleted ?? null,
        ]
      );
    }

    if (Array.isArray(body.fixtures)) {
      for (const fx of body.fixtures) {
        const cleanScore = (fx.actualScore ?? "").trim();
        if (cleanScore && !parseScore(cleanScore)) {
          return NextResponse.json(
            { error: `Invalid score format "${cleanScore}". Use format like 2-1.` },
            { status: 400 }
          );
        }
        const cleanScorers = Array.isArray(fx.actualScorers)
          ? fx.actualScorers.map((s) => s.trim()).filter(Boolean)
          : undefined;

        const nextStatus = fx.status || (cleanScore ? "FT" : "NS");
        await db.query(
          `UPDATE fixtures
           SET home_team = COALESCE($2, home_team),
               away_team = COALESCE($3, away_team),
               actual_score = COALESCE($4, actual_score),
               actual_scorers = COALESCE($5::jsonb, actual_scorers),
               status = $6
           WHERE id = $1 AND week_number = $7`,
          [
            fx.id,
            fx.homeTeam?.trim() || null,
            fx.awayTeam?.trim() || null,
            fx.actualScore !== undefined ? cleanScore : null,
            cleanScorers !== undefined ? JSON.stringify(cleanScorers) : null,
            nextStatus,
            weekNumber,
          ]
        );
      }
    }

    const detail = await getGameweekDetail(weekNumber, auth.user);
    return NextResponse.json({ ok: true, detail });
  } catch (err) {
    console.error(`PATCH /api/gameweeks/${weekNumber} error:`, err);
    return NextResponse.json({ error: "Failed to update gameweek" }, { status: 500 });
  }
}
