import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { syncGameweekScores } from "@/lib/api-football";

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return NextResponse.json({ error: "Sync disabled" }, { status: 503 });
  {
    const authHeader = request.headers.get("authorization");
    if (authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  try {
    const db = await getDb();
    // Check the schedule once before the deadline. Then wait until a result is plausible.
    const { rows: dueWeeks } = await db.query<{ week_number: number }>(
      `SELECT g.week_number FROM gameweeks g
       WHERE NOT g.is_completed AND g.week_number > 14
       AND (
         (g.deadline_at BETWEEN NOW() AND NOW() + interval '24 hours'
          AND (g.last_synced_at IS NULL OR g.last_synced_at < g.deadline_at - interval '24 hours'))
         OR EXISTS (
           SELECT 1 FROM fixtures f WHERE f.week_number = g.week_number
           AND NOT f.manual_result AND f.status NOT IN ('FT','AET','PEN')
           AND COALESCE(f.kickoff_at, g.deadline_at, CASE WHEN g.is_locked THEN NOW() - interval '105 minutes' END)
             <= NOW() - interval '105 minutes'
         )
       ) ORDER BY g.week_number`,
    );
    if (dueWeeks.length === 0) {
      return NextResponse.json({ ok: true, message: "No active matchday gameweeks to sync." });
    }

    const results = [];
    for (const gw of dueWeeks) {
      try {
        const syncRes = await syncGameweekScores(gw.week_number);
        results.push({ weekNumber: gw.week_number, updated: syncRes.updatedCount });
      } catch {
        results.push({ weekNumber: gw.week_number, failed: true });
      }
    }

    const ok = !results.some((r) => r.failed);
    return NextResponse.json({ ok, synced: results }, { status: ok ? 200 : 502 });
  } catch (err) {
    console.error("GET /api/cron/sync error:", err);
    return NextResponse.json({ error: "Cron sync failed" }, { status: 500 });
  }
}
