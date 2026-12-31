import { NextResponse } from "next/server";
import { getDb, getSessionSecret } from "@/lib/db";
import { getSessionFromCookies } from "@/lib/auth";
import { getAllPlayers } from "@/lib/league-data";

export async function GET() {
  try {
    const [secret, players] = await Promise.all([getSessionSecret(), getAllPlayers()]);
    const session = await getSessionFromCookies(secret);

    // Refresh admin status from DB in case it changed
    let activeSession = null;
    if (session) {
      const db = await getDb();
      const row = await db.query<{ id: number; name: string; is_admin: boolean }>(
        `SELECT id, name, is_admin FROM players WHERE id = $1 AND session_version = $2`,
        [session.playerId, session.version ?? 0],
      );
      if (row.rows.length > 0) {
        activeSession = {
          playerId: row.rows[0].id,
          playerName: row.rows[0].name,
          isAdmin: row.rows[0].is_admin,
        };
      }
    }

    return NextResponse.json({
      session: activeSession,
      players: players.map((p) => ({
        id: p.id,
        name: p.name,
        isAdmin: activeSession?.isAdmin ? p.isAdmin : false,
      })),
    });
  } catch (err) {
    console.error("GET /api/auth/me error:", err);
    return NextResponse.json({ error: "Failed to load session" }, { status: 500 });
  }
}
