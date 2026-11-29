import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkinFeedback, gardenStage } from "./growth-feedback";
import { ledgerVisibleForChild } from "./earned-stars";
import type { Dashboard } from "./model";
import { ledgerReadScope, scopeDashboard } from "./server/dashboard-scope";
import { ledgerDescription } from "./star-ledger";
import {
  dashboardWalletBalance,
  NEVER_REDEEMED_TIME,
  NO_WALLET_TIME,
  trustedTvStart,
  TV_STARTED_VOICE,
  UNKNOWN_WALLET_TIME,
  walletBalanceGate,
  walletVoiceGate,
} from "./wallet-start-balance";

describe("feature matrix: dashboard scoping, parent account book, ledger descriptions & wallet gates", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("scopes child/locked dashboards to one child and strips parent_free sessions", async () => {
    vi.stubEnv("APP_ORIGIN", "https://island.koxir.com:18443");
    const mockReq = { cookies: { get: () => ({ value: "a".repeat(64) }) } } as never;
    const parentScope = await ledgerReadScope({} as never, mockReq, { id: "u1", visitor: false });
    const familyScope = await ledgerReadScope({} as never, mockReq, { id: "u1", visitor: true });
    expect(parentScope.kind).toBe("parent");
    expect(familyScope.kind).toBe("family");
    expect(ledgerVisibleForChild(parentScope, "c1")).toBe(true);
    expect(ledgerVisibleForChild({ kind: "child", child_id: "c1" }, "c2")).toBe(false);
    expect(ledgerVisibleForChild({ kind: "locked", child_id: null }, "c1")).toBe(false);

    const raw = {
      family: { id: "f1" },
      children: [{ id: "c1" }, { id: "c2" }],
      custom_badges: [
        { id: "b1", child_id: "c1" },
        { id: "b2", child_id: "c2" },
      ],
      switch_sessions: [
        { id: "s1", child_id: "c1", parent_free: false },
        { id: "s2", child_id: "c1", parent_free: true },
        { id: "s3", child_id: "c2", parent_free: false },
      ],
      star_ledger: [
        { id: "l1", child_id: "c1" },
        { id: "l2", child_id: "c2" },
      ],
    };
    const scopedChild1 = scopeDashboard(raw, { kind: "child", child_id: "c1", channel_id: "ch1" }) as Record<string, unknown[]>;
    expect(scopedChild1.custom_badges).toHaveLength(1);
    expect(scopedChild1.switch_sessions).toEqual([{ id: "s1", child_id: "c1", parent_free: false }]);
    expect(scopedChild1.star_ledger).toEqual([{ id: "l1", child_id: "c1" }]);

    const scopedLocked = scopeDashboard(raw, { kind: "locked", child_id: null, channel_id: "ch0" }) as Record<string, unknown[]>;
    expect(scopedLocked.custom_badges).toEqual([]);
    expect(scopedLocked.star_ledger).toEqual([]);
  });

  it("formats star ledger descriptions, checkin feedback, and garden stages", () => {
    const dash = {
      habits: [{ id: "h1", name: "练字" }],
      checkins: [{ id: "chk1", habit_id: "h1", day: "2026-11-29", status: "approved" }],
      rewards: [{ id: "rw1", name: "看电影" }],
      redemptions: [{ id: "red1", reward_id: "rw1", reward_name: "看电影" }],
      timers: [{ id: "tm1", activity_label: "Switch", target_seconds: 1800 }],
      time_backfill_requests: [{ id: "bf1", activity_label: "平板", duration_seconds: 900 }],
      manual_star_grants: [{ id: "mg1", reason: "主动帮忙" }],
      star_adjustments: [{ id: "adj1", reason: "连续完成" }],
    } as unknown as Dashboard;

    expect(ledgerDescription(dash, { id: "1", child_id: "c1", amount: 2, source_type: "checkin", source_id: "chk1", created_at: "", posting_seq: 1, balance_before: 0, balance_after: 2 })).toBe("练字");
    expect(ledgerDescription(dash, { id: "2", child_id: "c1", amount: -2, source_type: "undo", source_id: "chk1", created_at: "", posting_seq: 2, balance_before: 2, balance_after: 0 })).toBe("撤销 · 练字");
    expect(ledgerDescription(dash, { id: "3", child_id: "c1", amount: -5, source_type: "redemption", source_id: "red1", created_at: "", posting_seq: 3, balance_before: 5, balance_after: 0 })).toBe("看电影");
    expect(ledgerDescription(dash, { id: "4", child_id: "c1", amount: -5, source_type: "timer_spend", source_id: "tm1", created_at: "", posting_seq: 4, balance_before: 5, balance_after: 0 })).toBe("Switch计时 · 30 分钟");
    expect(ledgerDescription(dash, { id: "5", child_id: "c1", amount: -3, source_type: "time_backfill", source_id: "bf1", created_at: "", posting_seq: 5, balance_before: 3, balance_after: 0 })).toBe("平板补记 · 15 分钟");

    expect(checkinFeedback([], [{ id: "k1", child_id: "c1", habit_id: "h1", day: "2026-11-29", status: "pending", stars: 1 }], "h1", "2026-11-29")?.pending).toBe(true);
    expect(checkinFeedback([{ id: "k1", child_id: "c1", habit_id: "h1", day: "2026-11-29", status: "approved", stars: 1 }], [{ id: "k1", child_id: "c1", habit_id: "h1", day: "2026-11-29", status: "approved", stars: 1 }], "h1", "2026-11-29")).toBeNull();
    expect(gardenStage(5)).toBe(3);
    expect(gardenStage(Number.NaN)).toBe(0);
  });

  it("verifies parent account book & statistics cover all source types and wallet gates fail closed", () => {
    const accountBookSrc = readFileSync(join(process.cwd(), "app/parent-account-book.tsx"), "utf8");
    const statsSrc = readFileSync(join(process.cwd(), "app/growth-statistics.tsx"), "utf8");
    for (const sourceType of ["checkin", "undo", "redemption", "refund", "manual_bonus", "manual_reversal", "custom_badge", "star_streak", "star_savings", "star_fishing", "world_character", "timer_spend", "time_backfill"]) {
      expect(accountBookSrc).toContain(sourceType);
      expect(statsSrc).toContain(sourceType);
    }

    expect(walletBalanceGate(undefined)).toBe(UNKNOWN_WALLET_TIME);
    expect(walletBalanceGate(0)).toBe(NO_WALLET_TIME);
    expect(walletBalanceGate(600)).toBe("");
    expect(dashboardWalletBalance([], "c1", "tv")).toBe(0);
    expect(walletVoiceGate(0, [], "c1", "tv")).toBe(NEVER_REDEEMED_TIME);
    expect(walletVoiceGate(0, [{ child_id: "c1", device_id: "tv", kind: "device_time" }], "c1", "tv")).toBe(NO_WALLET_TIME);

    const now = Date.parse("2026-11-29T10:00:00Z");
    expect(
      trustedTvStart(
        { id: "s1", child_id: "c1", device_id: "tv", state: "active", remote: { started_at: now / 1000 - 5, ends_at: now / 1000 + 300 } },
        { id: "s1", childId: "c1", deviceId: "tv" },
        now,
      ),
    ).toBe(true);
    expect(TV_STARTED_VOICE).toContain("看电视");
  });
});
