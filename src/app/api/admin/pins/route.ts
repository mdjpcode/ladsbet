import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { generateSecurePin, hashPin } from "@/lib/auth";
import { requireAdmin } from "@/lib/route-auth";

export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  const actor = auth.user.playerId;
  const body = await request.json().catch(() => null);
  const { action, playerId, weekNumber, isAdmin } = body ?? {};
  const reject = (error: string) => NextResponse.json({ error }, { status: 400 });
  if (
    !Number.isInteger(playerId) ||
    !["regenerate_one", "toggle_admin", "unlock_submission"].includes(action)
  )
    return reject("Invalid action");
  return (await getDb()).transaction(async (db) => {
    let pin;
    if (action === "unlock_submission") {
      if (!Number.isInteger(weekNumber)) return reject("Invalid week");
      const open = await db.query(
        `SELECT 1 FROM gameweeks WHERE week_number=$1 AND NOT is_locked
        AND NOT is_completed AND deadline_at>clock_timestamp() FOR UPDATE`,
        [weekNumber],
      );
      if (!open.rows.length) return reject("Week closed");
      const deleted = await db.query(
        "DELETE FROM week_submissions WHERE player_id=$1 AND week_number=$2 RETURNING player_id",
        [playerId, weekNumber],
      );
      if (!deleted.rows.length) return reject("No submission");
    } else {
      if (playerId === actor) return reject("Ask another administrator to change your own access");
      const players = await db.query<{ id: number; is_admin: boolean }>(
        "SELECT id,is_admin FROM players ORDER BY id FOR UPDATE",
      );
      if (
        !players.rows.some((p) => p.id === actor && p.is_admin) ||
        !players.rows.some((p) => p.id === playerId)
      )
        return reject("Check player permissions");
      if (action === "toggle_admin") {
        if (typeof isAdmin !== "boolean") return reject("Invalid role");
        await db.query("UPDATE players SET is_admin=$1, session_version=session_version+1 WHERE id=$2", [
          isAdmin,
          playerId,
        ]);
      } else {
        pin = generateSecurePin();
        await db.query(
          "UPDATE players SET pin_hash=$1, pin_encrypted=NULL,session_version=session_version+1,attempts=0,retry_at=NULL WHERE id=$2",
          [hashPin(pin), playerId],
        );
      }
    }
    await db.query("INSERT INTO league_audit(actor,action,target) VALUES ($1,$2,$3)", [
      actor,
      action === "unlock_submission"
        ? `unlock WK` + weekNumber
        : action === "toggle_admin"
          ? `admin ` + isAdmin
          : action,
      playerId,
    ]);
    return NextResponse.json({ ok: true, pin }, { headers: { "Cache-Control": "no-store" } });
  });
}
