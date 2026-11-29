import type { NextRequest } from "next/server";
import { sessionToken, digest, childViewer } from "@/lib/server/auth";
import { setChildContext } from "@/lib/server/child-access";
import { ledgerReadScope, scopeDashboard } from "@/lib/server/dashboard-scope";
import { transaction } from "@/lib/server/db";
import { failure, HttpError, json, readBody } from "@/lib/server/http";
import { balance, localDay, type Dashboard } from "@/lib/model";
import { buildWorldFishingSummary, type FishingCatchRow } from "@/lib/world-fishing";
import { computeWorldTerritory } from "@/lib/world-territory";

export const runtime = "nodejs";

const businessErrors = new Set([
  "authentication_required",
  "child_not_found",
  "idempotency_conflict",
  "auto_fishing_disabled",
  "invalid_request",
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  try {
    const body = await readBody(request);
    const childId = typeof body.childId === "string" ? body.childId.trim() : "";
    const action = body.action === "set_auto" ? "set_auto" : "cast";
    const practice = Boolean(body.practice);
    const source = body.source === "idle_auto" ? "idle_auto" : "manual";
    const enabled = body.enabled !== false;
    const rawRequestId = typeof body.requestId === "string" ? body.requestId.trim() : "";
    const requestId = UUID_RE.test(rawRequestId) ? rawRequestId : null;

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

      let castCatch: FishingCatchRow | null = null;
      let castBal: number | null = null;

      if (action === "set_auto") {
        await client.query("SELECT public.world_fishing_set_auto($1::uuid, $2::boolean) AS result", [
          childId,
          enabled,
        ]);
      } else {
        const castRes = (
          await client.query("SELECT public.world_fishing_cast($1::uuid, $2::boolean, $3::uuid, $4::text) AS result", [
            childId,
            practice,
            requestId,
            source,
          ])
        ).rows[0].result as { catch: FishingCatchRow; balance: number };
        castCatch = castRes.catch;
        castBal = Number(castRes.balance ?? 0);
      }

      const [rawDash, progressRes, fishingRes] = await Promise.all([
        client.query("SELECT public.get_dashboard() AS result"),
        client.query(
          "SELECT peak_balance, unlocked_level, auto_fishing_enabled FROM public.child_world_progress WHERE child_id = $1",
          [childId],
        ),
        client.query(
          "SELECT id, day::text AS day, is_rewarded, source, fish_id, fish_name, rarity, size_cm, weight_g, stars_awarded, created_at FROM public.child_fishing_catches WHERE child_id = $1 ORDER BY created_at DESC LIMIT 120",
          [childId],
        ),
      ]);

      const scoped = scopeDashboard(rawDash.rows[0].result, readScope) as Dashboard | null;
      const today = localDay(scoped?.family?.timezone || "Asia/Shanghai", new Date());
      const prog = progressRes.rows[0] as
        | { peak_balance?: number; unlocked_level?: number; auto_fishing_enabled?: boolean }
        | undefined;
      const bal = castBal !== null ? castBal : scoped ? balance(scoped, childId) : 0;
      const autoFishingEnabled = prog ? prog.auto_fishing_enabled !== false : true;

      return {
        catch: castCatch,
        balance: bal,
        territory: computeWorldTerritory(
          bal,
          prog ? Number(prog.peak_balance ?? 0) : bal,
          prog ? Number(prog.unlocked_level ?? 1) : 1,
        ),
        fishing: buildWorldFishingSummary(bal, today, fishingRes.rows as FishingCatchRow[], autoFishingEnabled),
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
