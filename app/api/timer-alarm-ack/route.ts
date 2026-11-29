import type { NextRequest } from "next/server";
import { sessionToken, digest, childViewer } from "@/lib/server/auth";
import { setChildContext } from "@/lib/server/child-access";
import { ledgerReadScope } from "@/lib/server/dashboard-scope";
import { transaction } from "@/lib/server/db";
import { failure, HttpError, json, readBody } from "@/lib/server/http";

export const runtime = "nodejs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type AckItem = { kind: "timer" | "device_usage"; id: string };

export async function POST(request: NextRequest) {
  try {
    const body = await readBody(request);
    if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 20) {
      throw new HttpError(400, "invalid_request");
    }

    const cleanItems: AckItem[] = [];
    for (const raw of body.items) {
      if (!raw || typeof raw !== "object") throw new HttpError(400, "invalid_request");
      const entry = raw as { kind?: unknown; id?: unknown };
      const kind = entry.kind === "timer" || entry.kind === "device_usage" ? entry.kind : null;
      const id = typeof entry.id === "string" ? entry.id.trim() : "";
      if (!kind || !UUID_RE.test(id)) throw new HttpError(400, "invalid_request");
      cleanItems.push({ kind, id });
    }

    const acked = await transaction(async (client) => {
      const user = await childViewer(request, client);
      if (!user) throw new HttpError(401, "authentication_required");
      await client.query("SET LOCAL ROLE authenticated");
      await client.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user.id]);
      await client.query("SELECT set_config('request.session_hash',$1,true)", [
        user.visitor ? "" : digest(sessionToken(request)!),
      ]);
      const readScope = await ledgerReadScope(client, request, user);
      await setChildContext(client, request);
      const scopedChildId = readScope.kind === "child" ? readScope.child_id : null;

      const res = await client.query("SELECT public.ack_countdown_alarm($1::jsonb, $2::uuid) AS acked", [
        JSON.stringify(cleanItems),
        scopedChildId,
      ]);
      return Number(res.rows[0]?.acked ?? 0);
    });

    return json({ data: { acked } });
  } catch (error) {
    return failure(error);
  }
}
