import { NextResponse } from "next/server";
import { syncFinishedScoresWithGemini } from "@/lib/gemini-football";
import { requireAdmin } from "@/lib/route-auth";

export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;

  try {
    const body = (await request.json()) as {
      weekNumber?: number;
      forceAllUnfinished?: boolean;
    };
    const weekNumber = Number(body.weekNumber);
    if (!Number.isInteger(weekNumber) || weekNumber < 1 || weekNumber > 38) {
      return NextResponse.json({ error: "Invalid weekNumber" }, { status: 400 });
    }
    const result = await syncFinishedScoresWithGemini(weekNumber, {
      forceAllUnfinished: body.forceAllUnfinished ?? true,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error("POST /api/admin/sync error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gemini score sync failed" },
      { status: 500 }
    );
  }
}
