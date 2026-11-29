import type { NextRequest } from "next/server";
import { sessionToken, digest, childViewer } from "@/lib/server/auth";
import { setChildContext } from "@/lib/server/child-access";
import { ledgerReadScope, scopeDashboard } from "@/lib/server/dashboard-scope";
import { transaction } from "@/lib/server/db";
import { failure, HttpError, json, readBody } from "@/lib/server/http";
import type { Dashboard } from "@/lib/model";
import { lifetimeEarnedStars } from "@/lib/badges";
import {
  islandCatalogState,
  islandDisplayName,
  resolveIslandStyle,
  validateIslandStyle,
} from "@/lib/island-style";

export const runtime = "nodejs";

const businessErrors = new Set([
  "authentication_required",
  "child_not_found",
  "invalid_island_style",
  "island_item_locked",
]);

export async function POST(request: NextRequest) {
  try {
    const body = await readBody(request);
    const requestedChildId = typeof body.childId === "string" ? body.childId.trim() : "";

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
      await client.query("SELECT public.settle_owned_device_usage()");
      const raw = (await client.query("SELECT public.get_dashboard() AS result")).rows[0].result;
      const scoped = scopeDashboard(raw, readScope) as Dashboard | null;
      if (!scoped || !scoped.family) throw new HttpError(404, "child_not_found");

      const childIndex = scoped.children.findIndex((c) => c.id === requestedChildId);
      if (childIndex < 0) throw new HttpError(404, "child_not_found");
      const targetChild = scoped.children[childIndex];

      if (readScope.kind === "child" && readScope.child_id !== targetChild.id) {
        throw new HttpError(403, "parent_required");
      }

      const lifetime = lifetimeEarnedStars(scoped, targetChild.id);
      const checked = validateIslandStyle(body.style, lifetime);
      if (!checked.ok) throw new HttpError(400, checked.error);

      const saved = (
        await client.query("SELECT public.child_island_style_save($1, $2::jsonb) AS style", [
          targetChild.id,
          JSON.stringify(checked.style),
        ])
      ).rows[0].style;

      const resolved = resolveIslandStyle(saved, lifetime, childIndex);
      return {
        style: resolved,
        displayName: islandDisplayName(resolved, targetChild.nickname),
        lifetime,
        catalog: islandCatalogState(lifetime),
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
