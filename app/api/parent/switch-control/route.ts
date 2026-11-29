import type { NextRequest } from "next/server";
import { sessionUser, sessionToken, digest } from "@/lib/server/auth";
import { transaction } from "@/lib/server/db";
import { failure, HttpError, json, readBody } from "@/lib/server/http";

export const runtime = "nodejs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const BUSINESS_ERRORS = new Set([
 "invalid_request_id",
 "invalid_device_duration",
 "invalid_switch_binding",
 "device_inactive",
 "switch_schedule_unsupported",
 "switch_not_ready",
 "switch_native_unverified",
 "switch_busy",
 "switch_not_active",
 "switch_operation_pending",
 "idempotency_conflict",
]);

export async function POST(request: NextRequest) {
 try {
  const body = await readBody(request);
  if (typeof body.parent_token !== "string" || !/^[a-f0-9]{64}$/.test(body.parent_token)) {
   throw new HttpError(403, "parent_required");
  }
  if (typeof body.binding_id !== "string" || !UUID_RE.test(body.binding_id)) {
   throw new HttpError(400, "invalid_switch_binding");
  }
  if (typeof body.request_id !== "string" || !UUID_RE.test(body.request_id)) {
   throw new HttpError(400, "invalid_request_id");
  }
  if (body.action !== "open" && body.action !== "extend" && body.action !== "close") {
   throw new HttpError(400, "invalid_action");
  }
  if (body.action === "open" || body.action === "extend") {
   const seconds = body.seconds;
   if (typeof seconds !== "number" || !Number.isInteger(seconds) || seconds < 60 || seconds > 10800) {
    throw new HttpError(400, "invalid_device_duration");
   }
  }
  if (!sessionToken(request)) throw new HttpError(401, "authentication_required");

  const data = await transaction(async client => {
   const user = await sessionUser(request, client);
   if (!user) throw new HttpError(401, "authentication_required");
   await client.query("SET LOCAL ROLE authenticated");
   await client.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user.id]);
   await client.query("SELECT set_config('request.session_hash',$1,true)", [digest(sessionToken(request)!)]);
   if (body.action === "open") {
    return (await client.query(
     "SELECT public.parent_switch_open($1,$2,$3,$4) AS result",
     [body.parent_token, body.binding_id, body.seconds, body.request_id],
    )).rows[0].result;
   }
   if (body.action === "extend") {
    return (await client.query(
     "SELECT public.parent_switch_extend($1,$2,$3,$4) AS result",
     [body.parent_token, body.binding_id, body.seconds, body.request_id],
    )).rows[0].result;
   }
   return (await client.query(
    "SELECT public.parent_switch_close($1,$2,$3) AS result",
    [body.parent_token, body.binding_id, body.request_id],
   )).rows[0].result;
  });

  return json({ data });
 } catch (error) {
  const dbError = error as { code?: string; message?: string };
  if (dbError.message === "parent_required" || dbError.message === "hardware_not_enabled") return json({ error: dbError.message }, 403);
  if (dbError.message === "authentication_required") return json({ error: "authentication_required" }, 401);
  if (dbError.code === "P0001" && BUSINESS_ERRORS.has(dbError.message || "")) {
   return json({ error: dbError.message }, 400);
  }
  if (dbError.code === "23505") return json({ error: "conflict_refresh" }, 409);
  return failure(error);
 }
}
