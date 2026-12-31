import { getDb } from "@/lib/db";

export async function GET() {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const ready = await Promise.race([
      getDb()
        .then((db) => db.query("SELECT 1 FROM app_settings WHERE key = 'seeded_v1'"))
        .then((r) => r.rows.length === 1),
      new Promise<boolean>((resolve) => {
        timeout = setTimeout(() => resolve(false), 5000);
      }),
    ]);
    return Response.json({ ready }, { status: ready ? 200 : 503 });
  } catch {
    return Response.json({ ready: false }, { status: 503 });
  } finally {
    clearTimeout(timeout);
  }
}
