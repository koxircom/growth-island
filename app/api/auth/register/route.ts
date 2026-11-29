import { randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";
import { digest, requestClientIp, setCookie } from "@/lib/server/auth";
import { transaction } from "@/lib/server/db";
import { failure, HttpError, json, readBody } from "@/lib/server/http";
import { accountToEmail, hashPassword, validAccount, validNewPassword } from "@/lib/server/password.mjs";

export const runtime = "nodejs";

const REGISTER_BUSINESS_ERRORS = new Set([
  "invalid_invite_code",
  "invite_expired",
  "invite_exhausted",
  "invalid_account",
  "invalid_family_name",
  "invalid_child_name",
  "invalid_timezone",
]);

export async function POST(request: NextRequest) {
  try {
    const body = await readBody(request);
    const inviteCode = typeof body.inviteCode === "string" ? body.inviteCode.trim().toUpperCase() : "";
    const account = typeof body.account === "string" ? body.account.trim() : "";
    const password = body.password;
    const confirmation = body.confirmation;
    const familyName = typeof body.familyName === "string" ? body.familyName.trim() : "";
    const childNickname = typeof body.childNickname === "string" ? body.childNickname.trim() : "";
    const timezone = typeof body.timezone === "string" && body.timezone.trim() ? body.timezone.trim() : "Asia/Shanghai";

    if (inviteCode.length < 6 || inviteCode.length > 64) throw new HttpError(400, "invalid_invite_code");
    if (!validAccount(account)) throw new HttpError(400, "invalid_account");
    if (!validNewPassword(password)) throw new HttpError(400, "password_too_short");
    if (password !== confirmation) throw new HttpError(400, "password_mismatch");
    if (!familyName || familyName.length > 40) throw new HttpError(400, "invalid_family_name");
    if (!childNickname || childNickname.length > 20) throw new HttpError(400, "invalid_child_name");

    const email = accountToEmail(account);
    const passwordHash = await hashPassword(password as string);
    const rawToken = randomBytes(32).toString("hex");
    const ip = requestClientIp(request);

    const created = await transaction(async client => {
      if (ip) {
        const ipKey = digest("register-ip:" + ip);
        await client.query("INSERT INTO auth.login_attempts(key_hash,attempts) VALUES($1,0) ON CONFLICT DO NOTHING", [ipKey]);
        const rate = (
          await client.query(
            "SELECT attempts,window_start < now()-interval '10 minutes' AS expired FROM auth.login_attempts WHERE key_hash=$1 FOR UPDATE",
            [ipKey],
          )
        ).rows[0];
        if (!rate.expired && rate.attempts >= 10) throw new HttpError(429, "login_rate_limited");
        await client.query(
          "UPDATE auth.login_attempts SET attempts=CASE WHEN window_start < now()-interval '10 minutes' THEN 1 ELSE attempts+1 END, " +
            "window_start=CASE WHEN window_start < now()-interval '10 minutes' THEN now() ELSE window_start END WHERE key_hash=$1",
          [ipKey],
        );
      }

      const row = (
        await client.query(
          "SELECT auth.register_family_with_invite($1,$2,$3,$4,$5,$6) AS result",
          [inviteCode, email, passwordHash, familyName, childNickname, timezone],
        )
      ).rows[0].result as { user_id: string; email: string; family_id: string };

      await client.query(
        "INSERT INTO auth.sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '30 days')",
        [digest(rawToken), row.user_id],
      );
      return row;
    });

    const response = json({
      session: { user: { id: created.user_id, email: created.email } },
      family_id: created.family_id,
    });
    setCookie(response, rawToken);
    return response;
  } catch (error) {
    const dbError = error as { code?: string; message?: string };
    if (dbError.code === "P0001" && dbError.message === "account_already_exists") {
      return json({ error: "account_already_exists" }, 409);
    }
    if (dbError.code === "P0001" && REGISTER_BUSINESS_ERRORS.has(dbError.message || "")) {
      return json({ error: dbError.message }, 400);
    }
    return failure(error);
  }
}
