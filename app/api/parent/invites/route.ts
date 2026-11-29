import type { NextRequest } from "next/server";
import { digest, sessionToken, sessionUser } from "@/lib/server/auth";
import { transaction } from "@/lib/server/db";
import { failure, HttpError, json, readBody } from "@/lib/server/http";

export const runtime = "nodejs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  try {
    const body = await readBody(request);
    if (typeof body.parent_token !== "string" || !/^[a-f0-9]{64}$/.test(body.parent_token)) {
      throw new HttpError(403, "parent_required");
    }
    const action = body.action;
    if (action !== "list" && action !== "create" && action !== "revoke") {
      throw new HttpError(400, "invalid_request");
    }
    if (!sessionToken(request)) throw new HttpError(401, "authentication_required");

    const data = await transaction(async client => {
      const user = await sessionUser(request, client);
      if (!user) throw new HttpError(401, "authentication_required");
      await client.query("SET LOCAL ROLE authenticated");
      await client.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user.id]);
      await client.query("SELECT set_config('request.session_hash',$1,true)", [digest(sessionToken(request)!)]);
      if (action === "list") {
        return (await client.query("SELECT public.parent_list_family_invites($1) AS result", [body.parent_token])).rows[0].result;
      }
      if (action === "create") {
        const note = typeof body.note === "string" ? body.note.trim().slice(0, 60) : "";
        const maxUses = typeof body.max_uses === "number" && Number.isInteger(body.max_uses) ? body.max_uses : 1;
        const expiresDays = typeof body.expires_days === "number" && Number.isInteger(body.expires_days) ? body.expires_days : 7;
        if (maxUses < 1 || maxUses > 50 || expiresDays < 1 || expiresDays > 90) {
          throw new HttpError(400, "invalid_request");
        }
        return (
          await client.query("SELECT public.parent_create_family_invite($1,$2,$3,$4) AS result", [
            body.parent_token,
            note,
            maxUses,
            expiresDays,
          ])
        ).rows[0].result;
      }
      if (typeof body.invite_id !== "string" || !UUID_RE.test(body.invite_id)) {
        throw new HttpError(400, "invalid_request");
      }
      return (await client.query("SELECT public.parent_revoke_family_invite($1,$2) AS result", [body.parent_token, body.invite_id])).rows[0].result;
    });

    return json({ data });
  } catch (error) {
    const dbError = error as { message?: string };
    if (dbError.message === "parent_required" || dbError.message === "hardware_not_enabled") {
      return json({ error: dbError.message }, 403);
    }
    if (dbError.message === "authentication_required") {
      return json({ error: "authentication_required" }, 401);
    }
    return failure(error);
  }
}
