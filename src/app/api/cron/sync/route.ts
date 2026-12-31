import { NextResponse } from "next/server";
import { getDb, isGameweekLocked } from "@/lib/db";
import { syncGameweekScores } from "@/lib/api-football";

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const authHeader = request.headers.get("authorization");
    if (authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  try {
    const db = await getDb();
    const res = await db.query<{
      week_number: number;
      deadline_at: string | Date | null;
      is_locked: boolean;
      is_completed: boolean;
    }>(`SELECT week_number, deadline_at, is_locked, is_completed FROM gameweeks WHERE is_completed = FALSE ORDER BY week_number ASC`);

    const activeLockedWeeks = res.rows.filter((gw) => isGameweekLocked(gw));
    if (activeLockedWeeks.length === 0) {
      return NextResponse.json({ ok: true, message: "No active matchday gameweeks to sync." });
    }

    const results = [];
    for (const gw of activeLockedWeeks) {
      const syncRes = await syncGameweekScores(gw.week_number);
      results.push({ weekNumber: gw.week_number, ...syncRes });
    }

    return NextResponse.json({ ok: true, synced: results });
  } catch (err) {
    console.error("GET /api/cron/sync error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Cron sync failed" },
      { status: 500 }
    );
  }
}
