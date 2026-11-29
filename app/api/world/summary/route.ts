import type { NextRequest } from "next/server";
import { sessionToken, digest, childViewer } from "@/lib/server/auth";
import { setChildContext } from "@/lib/server/child-access";
import { ledgerReadScope, scopeDashboard } from "@/lib/server/dashboard-scope";
import { transaction } from "@/lib/server/db";
import { failure, HttpError, json, readBody } from "@/lib/server/http";
import { localDay, type Dashboard } from "@/lib/model";
import { buildWorldSummary } from "@/lib/world-summary";
import type { FishingCatchRow } from "@/lib/world-fishing";
import type { OwnedCharacterRow } from "@/lib/world-characters";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const body = await readBody(request);
    const requestedChildId = typeof body.childId === "string" ? body.childId.trim() : "";

    const { dashboard, savedStyle, worldProgress, fishingRows, characterRows } = await transaction(async (client) => {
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
      await client.query("SELECT public.world_fishing_settle_offline()");
      const raw = (await client.query("SELECT public.get_dashboard() AS result")).rows[0].result;
      const scoped = scopeDashboard(raw, readScope) as Dashboard | null;
      if (!scoped || !scoped.family || !scoped.children?.length) {
        return {
          dashboard: scoped,
          savedStyle: undefined as unknown,
          worldProgress: undefined,
          fishingRows: [] as FishingCatchRow[],
          characterRows: [] as OwnedCharacterRow[],
        };
      }

      const selected =
        (requestedChildId ? scoped.children.find((c) => c.id === requestedChildId) : undefined) ||
        scoped.children[0];

      const [styleRes, progressRes, fishingRes, charRes] = await Promise.all([
        client.query("SELECT style FROM public.child_island_styles WHERE child_id = $1", [selected.id]),
        client.query("SELECT peak_balance, unlocked_level, auto_fishing_enabled FROM public.child_world_progress WHERE child_id = $1", [selected.id]),
        client.query(
          "SELECT id, day::text AS day, is_rewarded, source, fish_id, fish_name, rarity, size_cm, weight_g, stars_awarded, created_at FROM public.child_fishing_catches WHERE child_id = $1 ORDER BY created_at DESC LIMIT 120",
          [selected.id],
        ),
        client.query(
          "SELECT character_id, cost, placed, purchased_at FROM public.child_world_characters WHERE child_id = $1 ORDER BY purchased_at ASC",
          [selected.id],
        ),
      ]);

      const progRow = progressRes.rows[0] as { peak_balance?: number; unlocked_level?: number; auto_fishing_enabled?: boolean } | undefined;
      return {
        dashboard: scoped,
        savedStyle: styleRes.rows[0]?.style,
        worldProgress: progRow
          ? {
              peakBalance: Number(progRow.peak_balance ?? 0),
              unlockedLevel: Number(progRow.unlocked_level ?? 1),
              autoFishingEnabled: progRow.auto_fishing_enabled !== false,
            }
          : undefined,
        fishingRows: fishingRes.rows as FishingCatchRow[],
        characterRows: charRes.rows as OwnedCharacterRow[],
      };
    });

    if (!dashboard || !dashboard.family) {
      return json({ data: null });
    }
    const today = localDay(dashboard.family.timezone || "Asia/Shanghai", new Date());
    const summary = buildWorldSummary(dashboard, requestedChildId, today, savedStyle, {
      worldProgress,
      fishingRows,
      characterRows,
    });
    return json({ data: summary });
  } catch (error) {
    return failure(error);
  }
}
