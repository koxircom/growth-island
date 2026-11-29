import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  accountToEmail,
  formatAccountLabel,
  normalizeAccount,
  validAccount,
  validNewPassword,
} from "./server/password.mjs";
import { formatAccountLabel as formatClientAccountLabel, safeError } from "./model";

describe("v1.8.0 multi-family auth, invite gating & hardware isolation", () => {
  it("normalizes usernames and emails safely while mapping local family domains", () => {
    expect(normalizeAccount("  XiaoYu_01 ")).toBe("xiaoyu_01");
    expect(validAccount("xiaoyu_01")).toBe(true);
    expect(validAccount("friend@example.com")).toBe(true);
    expect(validAccount("a")).toBe(false);
    expect(validAccount("bad space")).toBe(false);

    expect(accountToEmail("XiaoYu_01")).toBe("xiaoyu_01@family.local");
    expect(accountToEmail("friend@example.com")).toBe("friend@example.com");

    expect(formatAccountLabel("household@local.invalid")).toBe("主家庭账号");
    expect(formatAccountLabel("xiaoyu_01@family.local")).toBe("xiaoyu_01");
    expect(formatClientAccountLabel("xiaoyu_01@family.local")).toBe("xiaoyu_01");
    expect(formatClientAccountLabel("household@local.invalid")).toBe("主家庭账号");

    expect(validNewPassword("12345")).toBe(false);
    expect(validNewPassword("123456")).toBe(true);
  });

  it("localizes phase 1 invite, account, child-limit, and hardware-isolation errors to Chinese", () => {
    for (const code of [
      "hardware_not_enabled",
      "invalid_invite_code",
      "invite_expired",
      "invite_exhausted",
      "account_already_exists",
      "invalid_account",
      "password_too_short",
      "invalid_family_name",
      "invalid_child_name",
      "four_children_maximum",
      "two_children_maximum",
    ]) {
      const msg = safeError(new Error(code));
      expect(msg).not.toBe(code);
      expect(/[\u4e00-\u9fa5]/.test(msg)).toBe(true);
    }
  });

  it("removes global-login DoS bucket and gates hardware UI + invite panel behind hardware_owner", () => {
    const authSrc = readFileSync(path.join(process.cwd(), "lib/server/auth.ts"), "utf8");
    expect(authSrc).not.toContain('digest("global-login")');
    expect(authSrc).toContain('digest("account:" + email)');
    expect(authSrc).toContain("auth.user_login_settings");

    const pageSrc = readFileSync(path.join(process.cwd(), "app/page.tsx"), "utf8");
    expect(pageSrc).toContain("使用邀请码创建家庭");
    expect(pageSrc).toContain("data.family.hardware_owner");
    expect(pageSrc).toContain("ParentFamilyInvites");

    const db070 = readFileSync(path.join(process.cwd(), "db/070_multi_family_auth_and_isolation.sql"), "utf8");
    expect(db070).toContain("four_children_maximum");
    expect(db070).toContain("private.assert_hardware_owner");
    expect(db070).toContain("auth.register_family_with_invite");
    expect(db070).toContain("public.parent_create_family_invite");
  });
});
