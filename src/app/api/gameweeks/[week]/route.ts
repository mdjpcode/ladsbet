import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getGameweekDetail } from "@/lib/league-data";
import { requireAdmin, requireSession } from "@/lib/route-auth";
import { parseScore } from "@/lib/scoring";

export async function GET(_request: Request, context: { params: Promise<{ week: string }> }) {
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

export async function PATCH(request: Request, context: { params: Promise<{ week: string }> }) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;

  const { week } = await context.params;
  const weekNumber = Number(week);
  if (!Number.isInteger(weekNumber)) {
    return NextResponse.json({ error: "Invalid week number" }, { status: 400 });
  }

  try {
    const body = (await request.json()) as {
      revision?: number;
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

    const edits = body.fixtures ?? [];
    const deadline = body.deadlineAt;
    const flag = (v: unknown) => v === undefined || typeof v === "boolean";
    if (
      !flag(body.isCompleted) ||
      !flag(body.isLocked) ||
      !Array.isArray(edits) ||
      (deadline !== undefined && (!deadline || !Number.isFinite(Date.parse(deadline)))) ||
      new Set(edits.map((e) => e?.id)).size !== edits.length ||
      edits.some(
        (e) =>
          !e ||
          typeof e.actualScore !== "string" ||
          (e.actualScore && !parseScore(e.actualScore)) ||
          !Array.isArray(e.actualScorers) ||
          e.actualScorers.some((n) => typeof n !== "string" || !n.trim()) ||
          (e.actualScore
            ? !["FT", "LIVE", "1H", "HT", "2H", "AET", "PEN"].includes(e.status || "")
            : e.status !== "NS" || e.actualScorers.length) ||
          (e.actualScore === "0-0" && e.actualScorers.length),
      )
    )
      return NextResponse.json({ error: "Check each result, status and deadline." }, { status: 400 });
    const conflict = await (
      await getDb()
    ).transaction(async (db) => {
      const gw = (
        await db.query<{ closed: boolean; revision: number; deadline_at: Date; is_completed: boolean }>(
          `SELECT *, is_locked OR is_completed OR deadline_at<=clock_timestamp() AS closed FROM gameweeks WHERE week_number=$1 FOR UPDATE`,
          [weekNumber],
        )
      ).rows[0];
      if (!gw || gw.revision !== body.revision) return "Week changed. Reload before saving.";
      if (weekNumber <= 14) return "Imported weeks are read only.";
      const fixtures = (
        await db.query<{ id: number; status: string; kickoff_at: Date }>(
          `SELECT * FROM fixtures WHERE week_number=$1`,
          [weekNumber],
        )
      ).rows;
      if (edits.some((e) => !fixtures.some((f) => f.id === e.id))) return "Unknown fixture";
      if (
        deadline &&
        (gw.closed || fixtures.some((f) => f.kickoff_at && +new Date(f.kickoff_at) < Date.parse(deadline)))
      )
        return "Deadline cannot be changed after lock or set beyond first kickoff.";
      if (body.isLocked === false && gw.closed) return "Revealed picks cannot be reopened.";
      if (!gw.closed && edits.length) return "Lock the week before recording results.";
      const final =
        fixtures.length > 0 &&
        fixtures.every((f) =>
          ["FT", "AET", "PEN"].includes(edits.find((e) => e.id === f.id)?.status ?? f.status),
        );
      if (body.isCompleted && !final) return "Finish all fixtures first.";
      for (const e of edits)
        await db.query(
          `UPDATE fixtures SET actual_score=$2,actual_scorers=$3::jsonb,status=$4,scorer_ids=NULL,manual_result=TRUE WHERE id=$1`,
          [e.id, e.actualScore, JSON.stringify(e.actualScorers), e.status],
        );
      await db.query(
        `UPDATE gameweeks SET deadline_at=COALESCE($2,deadline_at),is_locked=is_locked OR $3,
        is_completed=$4,revision=revision+1 WHERE week_number=$1`,
        [
          weekNumber,
          deadline ?? null,
          !!(gw.closed || body.isLocked || body.isCompleted),
          final && (body.isCompleted ?? gw.is_completed),
        ],
      );
      await db.query("INSERT INTO league_audit(actor,action,target) VALUES ($1,'week update',$2)", [
        auth.user.playerId,
        weekNumber,
      ]);
      return null;
    });
    if (conflict) return NextResponse.json({ error: conflict }, { status: 409 });
    const detail = await getGameweekDetail(weekNumber, auth.user);
    return NextResponse.json({ ok: true, detail });
  } catch (err) {
    console.error(`PATCH /api/gameweeks/${weekNumber} error:`, err);
    return NextResponse.json({ error: "Failed to update gameweek" }, { status: 500 });
  }
}
