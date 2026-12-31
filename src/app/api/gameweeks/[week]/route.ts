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
      markSynced?: boolean;
      fixtures?: Array<{
        id: number;
        homeTeam?: string;
        awayTeam?: string;
        kickoffAt?: string | null;
        actualScore?: string;
        actualScorers?: string[];
        ownGoals?: string[];
        status?: string;
        resultSource?: string;
        manualOverride?: boolean;
      }>;
    };

    const db = await getDb();

    if (
      body.deadlineAt !== undefined ||
      body.isLocked !== undefined ||
      body.isCompleted !== undefined ||
      body.markSynced
    ) {
      await db.query(
        `UPDATE gameweeks
         SET deadline_at = CASE WHEN $2::boolean THEN $3::timestamptz ELSE deadline_at END,
             is_locked = COALESCE($4, is_locked),
             is_completed = COALESCE($5, is_completed),
             last_synced_at = CASE WHEN $6::boolean THEN NOW() ELSE last_synced_at END
         WHERE week_number = $1`,
        [
          weekNumber,
          body.deadlineAt !== undefined,
          body.deadlineAt || null,
          body.isLocked ?? null,
          body.isCompleted ?? null,
          Boolean(body.markSynced),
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

        const cleanOwnGoals = Array.isArray(fx.ownGoals)
          ? fx.ownGoals.map((s) => s.trim()).filter(Boolean)
          : undefined;

        const nextStatus = fx.status || (cleanScore ? "FT" : "NS");
        const nextSource = fx.resultSource || "manual";
        const nextManualOverride =
          fx.manualOverride !== undefined
            ? fx.manualOverride
            : nextSource === "manual" && cleanScore.length > 0;

        await db.query(
          `UPDATE fixtures
           SET home_team = COALESCE($2, home_team),
               away_team = COALESCE($3, away_team),
               kickoff_at = CASE WHEN $4::boolean THEN $5::timestamptz ELSE kickoff_at END,
               actual_score = COALESCE($6, actual_score),
               actual_scorers = COALESCE($7::jsonb, actual_scorers),
               own_goals = COALESCE($8::jsonb, own_goals),
               status = $9,
               result_source = $10,
               manual_override = $11
           WHERE id = $1 AND week_number = $12`,
          [
            fx.id,
            fx.homeTeam?.trim() || null,
            fx.awayTeam?.trim() || null,
            fx.kickoffAt !== undefined,
            fx.kickoffAt || null,
            fx.actualScore !== undefined ? cleanScore : null,
            cleanScorers !== undefined ? JSON.stringify(cleanScorers) : null,
            cleanOwnGoals !== undefined ? JSON.stringify(cleanOwnGoals) : null,
            nextStatus,
            nextSource,
            nextManualOverride,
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
