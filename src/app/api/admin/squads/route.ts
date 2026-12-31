import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getTeamsAndSquads } from "@/lib/league-data";
import { requireAdmin } from "@/lib/route-auth";

export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;

  try {
    const body = (await request.json()) as {
      action: "apply_squad" | "add_player" | "remove_player";
      teamId?: number;
      mode?: "merge" | "replace";
      players?: Array<{
        name: string;
        position?: string | null;
        shirtNumber?: number | null;
      }>;
      playerName?: string;
      position?: string;
      squadPlayerId?: number;
    };

    const db = await getDb();

    if (body.action === "apply_squad") {
      const teamId = Number(body.teamId);
      const mode = body.mode === "replace" ? "replace" : "merge";
      const incoming = Array.isArray(body.players) ? body.players : [];

      if (!teamId || incoming.length === 0) {
        return NextResponse.json(
          { error: "Team ID and at least one player are required." },
          { status: 400 }
        );
      }

      if (mode === "replace") {
        await db.query(`DELETE FROM squad_players WHERE team_id = $1`, [teamId]);
      }

      let upserted = 0;
      for (const p of incoming) {
        const cleanName = String(p.name || "").trim();
        if (!cleanName) continue;
        const pos = p.position ? String(p.position).trim() : null;
        const num =
          p.shirtNumber !== null && p.shirtNumber !== undefined && Number.isInteger(Number(p.shirtNumber))
            ? Number(p.shirtNumber)
            : null;

        await db.query(
          `INSERT INTO squad_players (team_id, name, position, shirt_number)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (team_id, name) DO UPDATE SET
             position = COALESCE(EXCLUDED.position, squad_players.position),
             shirt_number = COALESCE(EXCLUDED.shirt_number, squad_players.shirt_number)`,
          [teamId, cleanName, pos, num]
        );
        upserted += 1;
      }

      await db.query(
        `INSERT INTO app_settings (key, value) VALUES ('squads_last_refreshed_at', $1)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [new Date().toISOString()]
      );

      const updated = await getTeamsAndSquads();
      return NextResponse.json({ ok: true, upserted, mode, ...updated });
    }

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
