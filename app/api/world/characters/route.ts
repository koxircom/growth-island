import type { NextRequest } from "next/server";
import { sessionToken, digest, childViewer } from "@/lib/server/auth";
import { setChildContext } from "@/lib/server/child-access";
import { ledgerReadScope, scopeDashboard } from "@/lib/server/dashboard-scope";
import { transaction } from "@/lib/server/db";
import { failure, HttpError, json, readBody } from "@/lib/server/http";
import { balance, type Dashboard } from "@/lib/model";
import { buildWorldCharactersSummary, type OwnedCharacterRow } from "@/lib/world-characters";
import { computeWorldTerritory } from "@/lib/world-territory";

export const runtime = "nodejs";

const businessErrors = new Set([
  "authentication_required",
  "child_not_found",
  "invalid_request",
  "invalid_character",
  "character_already_owned",
  "insufficient_stars",
  "idempotency_conflict",
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  try {
    const body = await readBody(request);
    const action = body.action === "toggle" ? "toggle" : "buy";
    const childId = typeof body.childId === "string" ? body.childId.trim() : "";
    const characterId = typeof body.characterId === "string" ? body.characterId.trim() : "";
    const rawRequestId = typeof body.requestId === "string" ? body.requestId.trim() : "";
    const parentToken = typeof body.parentToken === "string" ? body.parentToken : null;

    const data = await transaction(async (client) => {
      const user = await childViewer(request, client);
      if (!user) throw new HttpError(401, "authentication_required");
      await client.query("SET LOCAL ROLE authenticated");
      await client.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user.id]);
      await client.query("SELECT set_config('request.session_hash',$1,true)", [
        user.visitor ? "" : digest(sessionToken(request)!),
      ]);
      const readScope = await ledgerReadScope(client, request, user);
      await setChildContext(client, request);

      if (readScope.kind === "child" && readScope.child_id !== childId) {
        throw new HttpError(403, "parent_required");
      }

      if (action === "buy") {
        if (!UUID_RE.test(rawRequestId)) {
          throw new HttpError(400, "invalid_request");
        }
        await client.query("SELECT public.world_character_buy($1::uuid, $2::text, $3::uuid, $4::text)", [
          childId,
          characterId,
          rawRequestId,
          parentToken,
        ]);
      } else {
        const placed = Boolean(body.placed);
        await client.query("SELECT public.world_character_toggle($1::uuid, $2::text, $3::boolean)", [
          childId,
          characterId,
          placed,
        ]);
      }

      const [rawDash, progressRes, charRes] = await Promise.all([
        client.query("SELECT public.get_dashboard() AS result"),
        client.query("SELECT peak_balance, unlocked_level FROM public.child_world_progress WHERE child_id = $1", [childId]),
        client.query(
          "SELECT character_id, cost, placed, purchased_at FROM public.child_world_characters WHERE child_id = $1 ORDER BY purchased_at ASC",
          [childId],
        ),
      ]);

      const scoped = scopeDashboard(rawDash.rows[0].result, readScope) as Dashboard | null;
      const bal = scoped ? balance(scoped, childId) : 0;
      const prog = progressRes.rows[0] as { peak_balance?: number; unlocked_level?: number } | undefined;

      return {
        balance: bal,
        territory: computeWorldTerritory(
          bal,
          prog ? Number(prog.peak_balance ?? 0) : bal,
          prog ? Number(prog.unlocked_level ?? 1) : 1,
        ),
        characters: buildWorldCharactersSummary(bal, charRes.rows as OwnedCharacterRow[]),
      };
    });

    return json({ data });
  } catch (error) {
    const dbError = error as { code?: string; message?: string };
    if (dbError.code === "P0001" && businessErrors.has(dbError.message || "")) {
      return json({ error: dbError.message }, 400);
    }
    return failure(error);
  }
}
