import { NextResponse } from "next/server";
import { getDb, getSessionSecret } from "@/lib/db";
import { getSessionFromCookies } from "@/lib/auth";

export interface AuthenticatedPlayer {
  playerId: number;
  playerName: string;
  isAdmin: boolean;
}

export async function requireSession(): Promise<
  { user: AuthenticatedPlayer; error?: never } | { user?: never; error: NextResponse }
> {
  const secret = await getSessionSecret();
  const session = await getSessionFromCookies(secret);
  if (!session) {
    return { error: NextResponse.json({ error: "Sign in required" }, { status: 401 }) };
  }
  const db = await getDb();
  const res = await db.query<{ id: number; name: string; is_admin: boolean }>(
    `SELECT id, name, is_admin FROM players WHERE id = $1 AND session_version = $2`,
    [session.playerId, session.version ?? 0],
  );
  if (res.rows.length === 0) {
    return { error: NextResponse.json({ error: "Invalid session" }, { status: 401 }) };
  }
  return {
    user: {
      playerId: res.rows[0].id,
      playerName: res.rows[0].name,
      isAdmin: res.rows[0].is_admin,
    },
  };
}

export async function requireAdmin(): Promise<
  { user: AuthenticatedPlayer; error?: never } | { user?: never; error: NextResponse }
> {
  const result = await requireSession();
  if (result.error) return result;
  if (!result.user.isAdmin) {
    return { error: NextResponse.json({ error: "Admin access required" }, { status: 403 }) };
  }
  return result;
}
