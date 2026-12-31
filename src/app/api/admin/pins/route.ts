import { NextResponse } from "next/server";
import { getDb, getSessionSecret } from "@/lib/db";
import { decryptPin, encryptPin, generateSecurePin, hashPin } from "@/lib/auth";
import { requireAdmin } from "@/lib/route-auth";

export async function GET() {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;

  try {
    const [db, secret] = await Promise.all([getDb(), getSessionSecret()]);
    const res = await db.query<{
      id: number;
      name: string;
      is_admin: boolean;
      pin_encrypted: string | null;
    }>(`SELECT id, name, is_admin, pin_encrypted FROM players ORDER BY name ASC`);

    return NextResponse.json({
      players: res.rows.map((p) => ({
        playerId: p.id,
        playerName: p.name,
        isAdmin: p.is_admin,
        pin: decryptPin(p.pin_encrypted, secret),
      })),
    });
  } catch (err) {
    console.error("GET /api/admin/pins error:", err);
    return NextResponse.json({ error: "Failed to load player PINs" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;

  try {
    const body = (await request.json()) as {
      action: "regenerate_one" | "regenerate_all" | "toggle_admin" | "unlock_submission";
      playerId?: number;
      weekNumber?: number;
      isAdmin?: boolean;
    };

    const [db, secret] = await Promise.all([getDb(), getSessionSecret()]);

    if (body.action === "regenerate_one") {
      const playerId = Number(body.playerId);
      if (!playerId) {
        return NextResponse.json({ error: "Missing playerId" }, { status: 400 });
      }
      const pin = generateSecurePin();
      const pinHash = hashPin(pin);
      const pinEncrypted = encryptPin(pin, secret);
      const res = await db.query<{ id: number; name: string }>(
        `UPDATE players SET pin_hash = $1, pin_encrypted = $2 WHERE id = $3 RETURNING id, name`,
        [pinHash, pinEncrypted, playerId]
      );
      if (res.rows.length === 0) {
        return NextResponse.json({ error: "Player not found" }, { status: 404 });
      }
      return NextResponse.json({
        ok: true,
        pins: [{ playerId: res.rows[0].id, playerName: res.rows[0].name, pin }],
      });
    }

    if (body.action === "regenerate_all") {
      const playersRes = await db.query<{ id: number; name: string }>(
        `SELECT id, name FROM players ORDER BY name ASC`
      );
      const pins: Array<{ playerId: number; playerName: string; pin: string }> = [];
      for (const p of playersRes.rows) {
        const pin = generateSecurePin();
        await db.query(`UPDATE players SET pin_hash = $1, pin_encrypted = $2 WHERE id = $3`, [
          hashPin(pin),
          encryptPin(pin, secret),
          p.id,
        ]);
        pins.push({ playerId: p.id, playerName: p.name, pin });
      }
      return NextResponse.json({ ok: true, pins });
    }

    if (body.action === "toggle_admin") {
      const playerId = Number(body.playerId);
      if (!playerId) {
        return NextResponse.json({ error: "Missing playerId" }, { status: 400 });
      }
      if (playerId === auth.user.playerId && body.isAdmin === false) {
        return NextResponse.json(
          { error: "You cannot remove your own admin access." },
          { status: 400 }
        );
      }
      await db.query(`UPDATE players SET is_admin = $1 WHERE id = $2`, [
        Boolean(body.isAdmin),
        playerId,
      ]);
      return NextResponse.json({ ok: true });
    }

    if (body.action === "unlock_submission") {
      const playerId = Number(body.playerId);
      const weekNumber = Number(body.weekNumber);
      if (!playerId || !weekNumber) {
        return NextResponse.json({ error: "Missing playerId or weekNumber" }, { status: 400 });
      }
      await db.query(
        `DELETE FROM week_submissions WHERE week_number = $1 AND player_id = $2`,
        [weekNumber, playerId]
      );
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err) {
    console.error("POST /api/admin/pins error:", err);
    return NextResponse.json({ error: "Admin action failed" }, { status: 500 });
  }
}
