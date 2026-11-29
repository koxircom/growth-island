import { describe, expect, it } from "vitest";
import type { Dashboard } from "./model";
import { buildWorldSummary } from "./world-summary";

function baseDashboard(): Dashboard {
  return {
    family: { id: "fam-1", name: "方块一家", timezone: "Asia/Shanghai" },
    ledger_read_scope: { kind: "family", child_id: null, channel_id: "ch-1" },
    children: [
      { id: "c1", nickname: "星星", avatar: "astronaut", color: "#5f9c85", weekday_minutes: 20, weekend_minutes: 30 },
      { id: "c2", nickname: "月亮", avatar: "sprout", color: "#7aa772", weekday_minutes: 20, weekend_minutes: 30 },
    ],
    habits: [
      {
        id: "h1",
        child_id: "c1",
        name: "认真练字",
        icon: "pencil",
        color: "#5f9c85",
        weekdays: [1, 2, 3, 4, 5, 6, 7],
        target_count: 1,
        target_minutes: 15,
        stars: 2,
        requires_approval: false,
        active: true,
        category: "routine",
      },
      {
        id: "h2",
        child_id: "c1",
        name: "主动整理书桌",
        icon: "sparkles",
        color: "#6b8e5e",
        weekdays: [1, 2, 3, 4, 5, 6, 7],
        target_count: 1,
        target_minutes: 10,
        stars: 1,
        requires_approval: true,
        active: true,
        category: "occasional",
      },
      {
        id: "h3",
        child_id: "c2",
        name: "月亮的任务",
        icon: "sun",
        color: "#88a",
        weekdays: [1, 2, 3, 4, 5, 6, 7],
        target_count: 1,
        target_minutes: 10,
        stars: 1,
        requires_approval: false,
        active: true,
        category: "routine",
      },
    ],
    checkins: [
      { id: "ck1", child_id: "c1", habit_id: "h1", day: "2026-11-28", status: "approved", stars: 2, created_at: "2026-11-28T02:00:00Z" },
    ],
    timers: [],
    rewards: [
      { id: "r1", child_id: null, name: "Switch 游戏 15 分钟", cost: 15, kind: "device_time", active: true },
      { id: "r2", child_id: "c1", name: "周末乐高一套", cost: 80, kind: "activity", active: true },
      { id: "r3", child_id: "c2", name: "仅在晞", cost: 10, kind: "activity", active: true },
    ],
    redemptions: [],
    rests: [],
    star_balances: { c1: 65, c2: 18 },
    star_ledger: [
      { id: "sl1", child_id: "c1", amount: 65, source_type: "manual_bonus", source_id: "mg1", created_at: "2026-11-20T04:00:00Z", posting_seq: 1, balance_before: 0, balance_after: 65 },
    ],
    manual_star_grants: [{ id: "mg1", child_id: "c1", amount: 65, reason: "期初", created_at: "2026-11-20T04:00:00Z" }],
  };
}

describe("buildWorldSummary", () => {
  it("selects requested child and summarizes tasks, rewards, altitude beacons, and badges", () => {
    const summary = buildWorldSummary(baseDashboard(), "c1", "2026-11-28");
    expect(summary).not.toBeNull();
    expect(summary!.child.nickname).toBe("星星");
    expect(summary!.balance).toBe(65);
    expect(summary!.dailyGoal).toEqual({ done: 1, total: 1, rate: 100, rest: false });
    expect(summary!.tasks).toHaveLength(2);
    expect(summary!.tasks[0]).toMatchObject({ id: "h1", completed: true, doneCount: 1 });
    expect(summary!.tasks[1]).toMatchObject({ id: "h2", completed: false, category: "occasional" });

    expect(summary!.rewards.map((r) => r.id)).toEqual(["r1", "r2"]);
    expect(summary!.rewards[0]).toMatchObject({ affordable: true, gap: 0 });
    expect(summary!.rewards[1]).toMatchObject({ affordable: false, gap: 15 });

    expect(summary!.altitude.litBeacons).toEqual([20, 40, 60]);
    expect(summary!.altitude.currentMilestone).toBe(60);
    expect(summary!.altitude.nextMilestone).toBe(80);
    expect(summary!.altitude.gapToNext).toBe(15);

    expect(summary!.badges.visible).toBe(true);
    expect(summary!.badges.totalCount).toBe(10);
    expect(summary!.badges.unlockedCount).toBeGreaterThanOrEqual(3);
  });

  it("falls back to first child when requestedChildId is absent or unknown", () => {
    const summary = buildWorldSummary(baseDashboard(), "missing-id", "2026-11-28");
    expect(summary?.child.id).toBe("c1");
  });

  it("hides ledger badges when viewer scope is locked to another child", () => {
    const dash = baseDashboard();
    dash.ledger_read_scope = { kind: "locked", child_id: null, channel_id: "ch-locked" };
    const summary = buildWorldSummary(dash, "c2", "2026-11-28");
    expect(summary?.child.nickname).toBe("月亮");
    expect(summary?.balance).toBe(18);
    expect(summary?.altitude.litBeacons).toEqual([]);
    expect(summary?.altitude.nextMilestone).toBe(20);
    expect(summary?.badges.visible).toBe(false);
    expect(summary?.badges.items).toEqual([]);
    expect(summary?.island.lifetime).toBe(0);
    expect(summary?.island.style).toMatchObject({ color: "red", pet: "dog" });
  });

  it("includes per-child island style defaults and resolves saved custom styles by lifetime stars", () => {
    const firstDefault = buildWorldSummary(baseDashboard(), "c1", "2026-11-28");
    expect(firstDefault?.island.displayName).toBe("星星的小岛");
    expect(firstDefault?.island.lifetime).toBe(65);
    expect(firstDefault?.island.style).toMatchObject({
      terrain: "meadow",
      house: "cabin",
      color: "blue",
      pet: "cat",
      skin: "classic",
      decor: [],
    });

    const withSaved = buildWorldSummary(baseDashboard(), "c1", "2026-11-28", {
      v: 1,
      name: "在哲的雪地城堡",
      terrain: "snow",
      house: "castle",
      color: "purple",
      pet: "both",
      skin: "ocean",
      decor: ["lanterns", "fountain", "banner"],
    });
    expect(withSaved?.island.displayName).toBe("在哲的雪地城堡");
    expect(withSaved?.island.style).toEqual({
      v: 1,
      name: "在哲的雪地城堡",
      terrain: "snow",
      house: "cabin",
      color: "purple",
      pet: "both",
      skin: "ocean",
      decor: ["lanterns", "fountain"],
    });
  });

  it("includes 7-stage permanent territory, fishing odds/catches, and character store items", () => {
    const rich = buildWorldSummary(baseDashboard(), "c1", "2026-11-29", undefined, {
      worldProgress: { peakBalance: 160, unlockedLevel: 4 },
      fishingRows: [
        {
          id: "fc-1",
          day: "2026-11-29",
          is_rewarded: true,
          fish_id: "moon_koi",
          fish_name: "月光锦鲤",
          rarity: "rare",
          size_cm: 68,
          weight_g: 2950,
          stars_awarded: 2,
          created_at: "2026-11-29T04:00:00Z",
        },
      ],
      characterRows: [
        { character_id: "ender_dragon", cost: 10, placed: true, purchased_at: "2026-11-29T03:00:00Z" },
      ],
    });
    expect(rich?.territory.level).toBe(4);
    expect(rich?.territory.areaSqm).toBe(886);
    expect(rich?.fishing.canRewardToday).toBe(false);
    expect(rich?.fishing.totalStarEarned).toBe(2);
    expect(rich?.characters.ownedCount).toBe(1);
    expect(rich?.characters.placedIds).toEqual(["ender_dragon"]);
  });
});
