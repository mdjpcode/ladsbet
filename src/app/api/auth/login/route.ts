import { NextResponse } from "next/server";
import { getDb, getSessionSecret } from "@/lib/db";
import {
  SESSION_COOKIE_NAME,
  checkLoginRateLimit,
  clearLoginAttempts,
  createSessionToken,
  recordFailedLogin,
  verifyPin,
} from "@/lib/auth";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { playerId?: number; pin?: string };
    const playerId = Number(body.playerId);
    const pin = String(body.pin || "").trim();

    if (!playerId || !/^\d{6}$/.test(pin)) {
      return NextResponse.json(
        { error: "Select your name and enter your 6-digit PIN." },
        { status: 400 }
      );
    }

    const rateKey = `player:${playerId}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      return NextResponse.json(
        {
          error: `Too many incorrect attempts. Try again in ${Math.ceil(limit.retryAfterSec / 60)} min.`,
        },
        { status: 429 }
      );
    }

    const db = await getDb();
    const res = await db.query<{
      id: number;
      name: string;
      pin_hash: string;
      is_admin: boolean;
    }>(`SELECT id, name, pin_hash, is_admin FROM players WHERE id = $1`, [playerId]);

    const player = res.rows[0];
    if (!player || !verifyPin(pin, player.pin_hash)) {
      recordFailedLogin(rateKey);
      return NextResponse.json({ error: "Incorrect PIN. Please try again." }, { status: 401 });
    }

    clearLoginAttempts(rateKey);
    const secret = await getSessionSecret();
    const token = createSessionToken(
      {
        playerId: player.id,
        playerName: player.name,
        isAdmin: player.is_admin,
      },
      secret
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
