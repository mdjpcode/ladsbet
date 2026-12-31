import { NextResponse } from "next/server";
import { syncGameweekScores } from "@/lib/api-football";
import { requireAdmin } from "@/lib/route-auth";

export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;

  try {
    const body = (await request.json()) as { weekNumber?: number };
    const weekNumber = Number(body.weekNumber);
    if (!Number.isInteger(weekNumber) || weekNumber < 1 || weekNumber > 38) {
      return NextResponse.json({ error: "Invalid weekNumber" }, { status: 400 });
    }
    const result = await syncGameweekScores(weekNumber);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error("POST /api/admin/sync error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Score sync failed" },
      { status: 500 }
    );
  }
}
