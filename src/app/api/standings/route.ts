import { NextResponse } from "next/server";
import { getOverallStandings } from "@/lib/league-data";
import { requireSession } from "@/lib/route-auth";

export async function GET() {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const data = await getOverallStandings();
    return NextResponse.json(data);
  } catch (err) {
    console.error("GET /api/standings error:", err);
    return NextResponse.json({ error: "Failed to load standings" }, { status: 500 });
  }
}
