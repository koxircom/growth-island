import { pool } from "@/lib/server/db";
import { appOrigin, json } from "@/lib/server/http";
import { APP_VERSION } from "@/lib/version";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    appOrigin();
    await pool().query("SELECT 1");
    return json({ ok: true, version: APP_VERSION });
  } catch {
    return json({ ok: false }, 503);
  }
}
