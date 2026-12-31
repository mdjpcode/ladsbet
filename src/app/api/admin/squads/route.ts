import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { refreshAllSquadsFromApi } from "@/lib/api-football";
import { getTeamsAndSquads } from "@/lib/league-data";
import { requireAdmin } from "@/lib/route-auth";

export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;

  try {
    const body = (await request.json()) as {
      action: "refresh_api" | "add_player" | "remove_player";
      teamId?: number;
      playerName?: string;
      position?: string;
      squadPlayerId?: number;
    };

    if (body.action === "refresh_api") {
      const result = await refreshAllSquadsFromApi();
      const updated = await getTeamsAndSquads();
      return NextResponse.json({ ok: true, result, ...updated });
    }

    const db = await getDb();

    if (body.action === "add_player") {
      const teamId = Number(body.teamId);
      const name = String(body.playerName || "").trim();
      const position = body.position ? String(body.position).trim() : null;
      if (!teamId || !name) {
        return NextResponse.json({ error: "Team and player name are required." }, { status: 400 });
      }
      await db.query(
        `INSERT INTO squad_players (team_id, name, position)
         VALUES ($1, $2, $3)
         ON CONFLICT (team_id, name) DO UPDATE SET position = COALESCE(EXCLUDED.position, squad_players.position)`,
        [teamId, name, position]
      );
      const updated = await getTeamsAndSquads();
      return NextResponse.json({ ok: true, ...updated });
    }

    if (body.action === "remove_player") {
      const squadPlayerId = Number(body.squadPlayerId);
      if (!squadPlayerId) {
        return NextResponse.json({ error: "Missing squadPlayerId" }, { status: 400 });
      }
      await db.query(`DELETE FROM squad_players WHERE id = $1`, [squadPlayerId]);
      const updated = await getTeamsAndSquads();
      return NextResponse.json({ ok: true, ...updated });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err) {
    console.error("POST /api/admin/squads error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Squad update failed" },
      { status: 500 }
    );
  }
}
