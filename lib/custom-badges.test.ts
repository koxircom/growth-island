import { describe, expect, it } from "vitest";
import { statisticsView } from "../app/growth-statistics";
import { lifetimeEarnedStars } from "./badges";
import {
  CUSTOM_BADGE_AWARDED_VOICE,
  CUSTOM_BADGE_RANK_LIST,
  CUSTOM_BADGE_TEMPLATES,
  findCustomBadgeTemplate,
  starsForCustomBadgeRank,
} from "./custom-badges";
import { earnedStarDays, effectiveEarnedStarBreakdown } from "./earned-stars";
import type { Dashboard } from "./model";
import { scopeDashboard } from "./server/dashboard-scope";
import { buildWorldSummary } from "./world-summary";

describe("custom growth badges (S / SS / SSS)", () => {
  it("defines 10 unique badge templates and strict S=5, SS=10, SSS=15 star rewards", () => {
    expect(CUSTOM_BADGE_TEMPLATES).toHaveLength(10);
    const keys = new Set(CUSTOM_BADGE_TEMPLATES.map((t) => t.key));
    expect(keys.size).toBe(10);
    for (const t of CUSTOM_BADGE_TEMPLATES) {
      expect(t.name.length).toBeGreaterThan(0);
      expect(findCustomBadgeTemplate(t.key).key).toBe(t.key);
    }

    expect(CUSTOM_BADGE_RANK_LIST.map((r) => [r.rank, r.stars])).toEqual([
      ["S", 5],
      ["SS", 10],
      ["SSS", 15],
    ]);
    expect(starsForCustomBadgeRank("S")).toBe(5);
    expect(starsForCustomBadgeRank("SS")).toBe(10);
    expect(starsForCustomBadgeRank("SSS")).toBe(15);
    expect(CUSTOM_BADGE_AWARDED_VOICE).toContain("徽章");
  });

  it("credits custom_badge stars into earned breakdown, lifetime stars, statistics, scoping, and 3D world", () => {
    const dash = {
      family: { id: "fam-1", name: "方块一家", timezone: "Asia/Shanghai" },
      ledger_read_scope: { kind: "parent", child_id: null, channel_id: "p1" },
      children: [
        { id: "c1", nickname: "星星", avatar: "astronaut", color: "#5f9c85", weekday_minutes: 20, weekend_minutes: 30 },
        { id: "c2", nickname: "月亮", avatar: "sprout", color: "#7aa772", weekday_minutes: 20, weekend_minutes: 30 },
      ],
      habits: [],
      checkins: [],
      timers: [],
      rewards: [],
      redemptions: [],
      rests: [],
      star_balances: { c1: 25, c2: 5 },
      custom_badges: [
        {
          id: "cb1",
          child_id: "c1",
          badge_key: "warm_guardian",
          title: "关门守护爸爸午睡",
          note: "提醒妹妹安静一点",
          rank: "SS",
          stars: 10,
          created_at: "2026-11-29T05:00:00Z",
        },
        {
          id: "cb2",
          child_id: "c1",
          badge_key: "independent_star",
          title: "独立睡前整理",
          note: "",
          rank: "SSS",
          stars: 15,
          created_at: "2026-11-29T06:00:00Z",
        },
        {
          id: "cb3",
          child_id: "c2",
          badge_key: "gentle_manners",
          title: "乖乖小声说话",
          note: "",
          rank: "S",
          stars: 5,
          created_at: "2026-11-29T05:00:00Z",
        },
      ],
      star_ledger: [
        { id: "l1", child_id: "c1", amount: 10, source_type: "custom_badge", source_id: "cb1", created_at: "2026-11-29T05:00:00Z", posting_seq: 1, balance_before: 0, balance_after: 10 },
        { id: "l2", child_id: "c1", amount: 15, source_type: "custom_badge", source_id: "cb2", created_at: "2026-11-29T06:00:00Z", posting_seq: 2, balance_before: 10, balance_after: 25 },
        { id: "l3", child_id: "c2", amount: 5, source_type: "custom_badge", source_id: "cb3", created_at: "2026-11-29T05:00:00Z", posting_seq: 3, balance_before: 0, balance_after: 5 },
      ],
    } as unknown as Dashboard;

    expect(lifetimeEarnedStars(dash, "c1")).toBe(25);
    expect(earnedStarDays(dash, "c1", "2026-11-29", 3).at(-1)).toMatchObject({ day: "2026-11-29", amount: 25, count: 2 });

    const breakdown = effectiveEarnedStarBreakdown(dash, "c1", "2026-11-29", 3).at(-1);
    expect(breakdown?.amount).toBe(25);
    expect(breakdown?.regularAmount).toBe(25);
    expect(breakdown?.items.map((i) => i.label)).toEqual([
      "成长徽章 [SS]：关门守护爸爸午睡",
      "成长徽章 [SSS]：独立睡前整理",
    ]);

    const stats = statisticsView({
      timezone: "Asia/Shanghai",
      period: "week",
      start: "2026-11-23",
      end: "2026-11-30",
      as_of: "2026-11-29T08:00:00Z",
      buckets: [],
      stars: [
        { date: "2026-11-29", child_id: "c1", source_type: "custom_badge", amount: 25, count: 2 },
      ],
      redemptions: [],
      balances: [{ child_id: "c1", balance: 25 }],
      notes: [],
    });
    expect(stats.income).toBe(25);

    const world = buildWorldSummary(dash, "c1", "2026-11-29");
    expect(world?.badges.customItems).toHaveLength(2);
    expect(world?.badges.customItems[0]).toMatchObject({
      title: "独立睡前整理",
      rank: "SSS",
      stars: 15,
    });

    const childScoped = scopeDashboard(dash, {
      kind: "child",
      child_id: "c1",
      channel_id: "ch-c1",
    }) as Dashboard;
    expect(childScoped.custom_badges?.every((b) => b.child_id === "c1")).toBe(true);
    expect(childScoped.custom_badges).toHaveLength(2);
  });
});
