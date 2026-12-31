import { NextResponse } from "next/server";
import { getDb, getSessionSecret } from "@/lib/db";
import { SESSION_COOKIE_NAME, createSessionToken, verifyPin } from "@/lib/auth";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { playerId?: number; pin?: string };
    const playerId = Number(body.playerId);
    const pin = String(body.pin || "").trim();

    if (!playerId || !/^\d{6}$/.test(pin)) {
      return NextResponse.json({ error: "Select your name and enter your 6-digit PIN." }, { status: 400 });
    }

    const db = await getDb();
    const player = await db.transaction(async (tx) => {
      const { rows } = await tx.query<{
        id: number;
        name: string;
        pin_hash: string;
        is_admin: boolean;
        session_version: number;
        blocked: boolean;
      }>(`SELECT *, attempts >= 6 AND retry_at > NOW() AS blocked FROM players WHERE id=$1 FOR UPDATE`, [
        playerId,
      ]);
      const row = rows[0];
      if (!row || row.blocked) return row;
      if (!(await verifyPin(pin, row.pin_hash))) {
        await tx.query(
          `UPDATE players SET attempts=CASE WHEN retry_at>NOW() THEN attempts+1 ELSE 1 END,
          retry_at=CASE WHEN retry_at>NOW() THEN retry_at ELSE NOW()+interval '15 minutes' END WHERE id=$1`,
          [playerId],
        );
        return null;
      }
      await tx.query("UPDATE players SET attempts=0,retry_at=NULL WHERE id=$1", [playerId]);
      return row;
    });
    if (!player) return NextResponse.json({ error: "Incorrect PIN." }, { status: 401 });
    if (player.blocked)
      return NextResponse.json({ error: "Too many attempts. Try again later." }, { status: 429 });
    const secret = await getSessionSecret();
    const token = createSessionToken(
      {
        playerId: player.id,
        playerName: player.name,
        isAdmin: player.is_admin,
        version: player.session_version,
      },
      secret,
    );

    const response = NextResponse.json({
      session: {
        playerId: player.id,
        playerName: player.name,
        isAdmin: player.is_admin,
      },
    });

    response.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });

    return response;
  } catch (err) {
    console.error("POST /api/auth/login error:", err);
    return NextResponse.json({ error: "Login failed" }, { status: 500 });
  }
}
