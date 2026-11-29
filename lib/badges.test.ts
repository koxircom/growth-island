import { describe, expect, it } from "vitest";
import { ALTITUDE_CLIMB_VOICE, BADGE_UNLOCKED_VOICE, computeChildBadges } from "./badges";
import type { Dashboard } from "./model";

describe("computeChildBadges", () => {
  it("computes all 10 history-derived permanent badges cleanly", () => {
    const ledger = [
      ...Array.from({ length: 12 }, (_, i) => ({
        id: `l-${i}`,
        child_id: "c1",
        amount: 20,
        source_type: "checkin",
        source_id: `chk-${i}`,
        created_at: `2026-11-${String(10 + i).padStart(2, "0")}T04:00:00Z`,
      })),
      { id: "s1", child_id: "c1", amount: 2, source_type: "star_streak", source_id: "adj-1", created_at: "2026-11-18T04:00:00Z" },
      { id: "v1", child_id: "c1", amount: 3, source_type: "star_savings", source_id: "adj-2", created_at: "2026-11-23T00:00:00Z" },
      { id: "r1", child_id: "c1", amount: -100, source_type: "redemption", source_id: "red-1", created_at: "2026-11-24T04:00:00Z" },
    ];
    const checkins = Array.from({ length: 12 }, (_, i) => ({
      id: `chk-${i}`,
      habit_id: "h1",
      child_id: "c1",
      day: `2026-11-${String(10 + i).padStart(2, "0")}`,
      status: "approved",
      created_at: `2026-11-${String(10 + i).padStart(2, "0")}T04:00:00Z`,
    }));
    const d = {
      family: { id: "f1", name: "家", timezone: "Asia/Shanghai" },
      children: [{ id: "c1", nickname: "老大", avatar: "bear", color: "#4b8977", weekday_minutes: 0, weekend_minutes: 0 }],
      star_balances: { c1: 25 },
      star_ledger: ledger,
      checkins,
      star_adjustments: [
        { id: "adj-1", child_id: "c1", kind: "streak", amount: 2, period_day: "2026-11-18", created_at: "2026-11-18T04:00:00Z" },
        { id: "adj-2", child_id: "c1", kind: "savings", amount: 3, period_day: "2026-11-23", created_at: "2026-11-23T00:00:00Z" },
      ],
      manual_star_grants: [],
      redemptions: [{ id: "red-1", child_id: "c1", status: "approved", created_at: "2026-11-24T04:00:00Z" }],
      ledger_read_scope: { kind: "parent", child_id: null, channel_id: "p" },
    } as unknown as Dashboard;

    const result = computeChildBadges(d, "c1", "2026-11-28");
    expect(result.visible).toBe(true);
    expect(result.totalCount).toBe(10);
    // All 10 unlocked: gross=125 (>=100), peakBalance=125 (>=100), streak=12 (>=7), streak+savings adjustments present!
    expect(result.unlockedCount).toBe(10);
    expect(BADGE_UNLOCKED_VOICE).toContain("徽章");
    expect(ALTITUDE_CLIMB_VOICE).toContain("高度");
  });
});
