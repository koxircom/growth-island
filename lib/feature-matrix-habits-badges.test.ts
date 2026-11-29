import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BADGE_UNLOCKED_VOICE,
  computeChildBadges,
  detectNewlyUnlockedBadges,
  lifetimeEarnedStars,
  SEEN_BADGES_STORAGE_KEY,
} from "./badges";
import { CHILD_AUDIO, RULE_STREAK_TEXT } from "./child-audio-manifest";
import {
  CUSTOM_BADGE_AWARDED_VOICE,
  CUSTOM_BADGE_RANK_LIST,
  CUSTOM_BADGE_TEMPLATES,
  findCustomBadgeTemplate,
  starsForCustomBadgeRank,
} from "./custom-badges";
import { displayHabitGroups } from "./habit-display-groups";
import { groupHabits, rangeSelection } from "./habit-rule-groups";
import {
  habitStreakStatus,
  STREAK_ALMOST_VOICE,
  STREAK_MAX_VISIBLE_DOTS,
  STREAK_WEEKLY_CAP,
} from "./habit-streak";
import { habitTemplates } from "./habit-templates";
import {
  approvedActivityCount,
  countsForDailyGoal,
  habitCategory,
  habitsAt,
  latestCheckin,
  newestFirst,
  progress,
  type Checkin,
  type Dashboard,
  type Habit,
} from "./model";
import { visibleChildHabits } from "./visible-child-habits";

function makeHabit(overrides: Partial<Habit> = {}): Habit {
  return {
    id: "h-read",
    child_id: "c1",
    name: "睡前阅读",
    icon: "book",
    color: "#4b8977",
    weekdays: [1, 2, 3, 4, 5, 6, 7],
    target_count: 1,
    target_minutes: 20,
    stars: 2,
    requires_approval: true,
    active: true,
    category: "routine",
    ...overrides,
  };
}

function makeDashboard(overrides: Partial<Dashboard> = {}): Dashboard {
  return {
    family: { id: "fam-1", name: "测试之家", timezone: "Asia/Shanghai" },
    ledger_read_scope: { kind: "parent", child_id: null, channel_id: "p-1" },
    children: [
      { id: "c1", nickname: "星星", avatar: "astronaut", color: "#4b8977", weekday_minutes: 20, weekend_minutes: 30 },
      { id: "c2", nickname: "月亮", avatar: "sprout", color: "#7aa772", weekday_minutes: 20, weekend_minutes: 30 },
    ],
    habits: [makeHabit()],
    checkins: [],
    timers: [],
    rewards: [],
    redemptions: [],
    rests: [],
    star_balances: { c1: 0, c2: 0 },
    star_rule_versions: [
      {
        id: "sr-1",
        epoch_id: "ep-1",
        revision: 1,
        child_id: "c1",
        timezone: "Asia/Shanghai",
        effective_day: "2026-11-01",
        effective_week: "2026-10-26",
        deduction_limit: 3,
        streak_enabled: true,
        savings_enabled: true,
        habit_ids: ["h-read"],
        created_at: "2026-11-01T00:00:00Z",
      },
    ],
    star_rule_transitions: [],
    star_settlements: [],
    star_adjustments: [],
    custom_badges: [],
    star_ledger: [],
    manual_star_grants: [],
    ...overrides,
  } as unknown as Dashboard;
}

describe("feature matrix: habits, check-ins, undo, HabitStreakPill & db/062 streak rewards", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("handles routine vs occasional visibility, rest days, versioned habitsAt, and daily progress", () => {
    const routine = makeHabit({ id: "h1", weekdays: [1, 3, 5], target_count: 2 });
    const occasional = makeHabit({ id: "h2", category: "occasional", weekdays: [7], active: true });
    const paused = makeHabit({ id: "h3", active: false });

    expect(habitCategory(routine)).toBe("routine");
    expect(habitCategory(occasional)).toBe("occasional");
    expect(countsForDailyGoal(routine, "2026-11-23")).toBe(true); // Monday
    expect(countsForDailyGoal(routine, "2026-11-24")).toBe(false); // Tuesday
    expect(countsForDailyGoal(occasional, "2026-11-23")).toBe(false);

    const dash = makeDashboard({
      habits: [routine, occasional, paused],
      habit_versions: [
        { ...routine, habit_id: "h1", effective_day: "2026-11-01", archived: false },
        { ...occasional, habit_id: "h2", effective_day: "2026-11-01", archived: false },
        { ...paused, habit_id: "h3", effective_day: "2026-11-01", archived: false },
      ],
      checkins: [
        { id: "k1", child_id: "c1", habit_id: "h1", day: "2026-11-23", status: "approved", stars: 2, created_at: "2026-11-23T01:00:00Z" },
        { id: "k2", child_id: "c1", habit_id: "h1", day: "2026-11-23", status: "pending", stars: 2, created_at: "2026-11-23T02:00:00Z" },
      ],
    });

    expect(visibleChildHabits(dash, "c1", "2026-11-23").map((h) => h.id)).toEqual(["h1", "h2"]);
    expect(approvedActivityCount(dash, "c1", "2026-11-23")).toBe(1);
    expect(progress(dash, "c1", "2026-11-23")).toEqual({ done: 1, total: 2, rate: 50, rest: false });
    expect(habitsAt(dash, "2026-11-23")).toHaveLength(3);

    const restDash = makeDashboard({
      habits: [routine],
      rests: [{ id: "r1", child_id: "c1", day: "2026-11-23", reason: "生病休息" }],
    });
    expect(progress(restDash, "c1", "2026-11-23")).toEqual({ done: 0, total: 0, rate: 0, rest: true });
    expect(habitStreakStatus(restDash, "c1", routine, "2026-11-23", "2026-11-23")).toBeNull();
  });

  it("supports undo ordering, habit grouping, shift-range selection, and templates without mutation", () => {
    const rows: Checkin[] = [
      { id: "old", child_id: "c1", habit_id: "h1", day: "2026-11-23", status: "approved", stars: 2, created_at: "2026-11-23T01:00:00Z" },
      { id: "new-pending", child_id: "c1", habit_id: "h1", day: "2026-11-23", status: "pending", stars: 2, created_at: "2026-11-23T03:00:00Z" },
    ];
    expect(newestFirst(rows, (r) => r.created_at).map((r) => r.id)).toEqual(["new-pending", "old"]);
    expect(latestCheckin(rows)?.id).toBe("new-pending");

    const h1 = makeHabit({ id: "h1", child_id: "c1", active: true });
    const h2 = makeHabit({ id: "h2", child_id: "c2", active: false });
    const h1Dup = makeHabit({ id: "h3", child_id: "c1", active: true });
    expect(groupHabits([h1, h2, h1Dup])).toHaveLength(3);
    expect(displayHabitGroups([h1, h2])).toHaveLength(1);
    expect(rangeSelection(["a", "b", "c", "d"], ["a"], "a", "c", true, true)).toEqual(["a", "b", "c"]);
    expect(habitTemplates.length).toBeGreaterThanOrEqual(8);
  });

  it("computes expanding multi-dot streak states, db/062 Day 3+ / 7th day / 15★ cap, and verifies HabitStreakPill UI contract", () => {
    const habit = makeHabit();

    expect(habitStreakStatus(makeDashboard(), "c1", habit, "2026-11-29", "2026-11-29")).toMatchObject({
      consecutive: 0,
      totalDots: 3,
      litDots: 0,
      remaining: 3,
      todayAward: 0,
      nextAward: 1,
    });

    const day2Dash = makeDashboard({
      star_settlements: [
        { id: 1, child_id: "c1", kind: "day", period_day: "2026-11-28", rule_id: "sr-1", detail: { enabled: true, habits: [{ habit_id: "h-read", consecutive: 2 }] }, created_at: "2026-11-28T16:00:00Z" },
      ],
    });
    expect(habitStreakStatus(day2Dash, "c1", habit, "2026-11-29", "2026-11-29")).toMatchObject({
      consecutive: 2,
      doneToday: false,
      totalDots: 3,
      litDots: 2,
      remaining: 1,
      nextAward: 1,
    });

    const day6PendingDash = makeDashboard({
      star_settlements: [
        { id: 1, child_id: "c1", kind: "day", period_day: "2026-11-28", rule_id: "sr-1", detail: { enabled: true, habits: [{ habit_id: "h-read", consecutive: 6 }] }, created_at: "2026-11-28T16:00:00Z" },
      ],
    });
    expect(habitStreakStatus(day6PendingDash, "c1", habit, "2026-11-29", "2026-11-29")).toMatchObject({
      consecutive: 6,
      doneToday: false,
      totalDots: 7,
      litDots: 6,
      remaining: 1,
      nextAward: 2,
    });

    const day7DoneDash = makeDashboard({
      star_settlements: day6PendingDash.star_settlements,
      checkins: [{ id: "k7", child_id: "c1", habit_id: "h-read", day: "2026-11-29", status: "approved", stars: 2, created_at: "2026-11-29T02:00:00Z" }],
    });
    expect(habitStreakStatus(day7DoneDash, "c1", habit, "2026-11-29", "2026-11-29")).toMatchObject({
      consecutive: 7,
      doneToday: true,
      totalDots: 7,
      litDots: 7,
      todayAward: 2,
      milestoneHitToday: true,
    });

    const day16DoneDash = makeDashboard({
      star_settlements: [
        { id: 1, child_id: "c1", kind: "day", period_day: "2026-11-28", rule_id: "sr-1", detail: { enabled: true, habits: [{ habit_id: "h-read", consecutive: 15 }] }, created_at: "2026-11-28T16:00:00Z" },
      ],
      checkins: [{ id: "k16", child_id: "c1", habit_id: "h-read", day: "2026-11-29", status: "approved", stars: 2, created_at: "2026-11-29T02:00:00Z" }],
    });
    expect(habitStreakStatus(day16DoneDash, "c1", habit, "2026-11-29", "2026-11-29")).toMatchObject({
      consecutive: 16,
      totalDots: STREAK_MAX_VISIBLE_DOTS,
      litDots: STREAK_MAX_VISIBLE_DOTS,
      overflowDays: 2,
      todayAward: 1,
    });

    // Reversed streak adjustment must not eat into the 15★ weekly cap
    const reversedCapDash = makeDashboard({
      star_settlements: day2Dash.star_settlements,
      checkins: [{ id: "k3", child_id: "c1", habit_id: "h-read", day: "2026-11-29", status: "approved", stars: 2, created_at: "2026-11-29T02:00:00Z" }],
      star_adjustments: [
        { id: "a1", child_id: "c1", kind: "streak", amount: 14, reason: "连续", related_id: null, rule_id: "sr-1", period_day: "2026-11-25", timezone: "Asia/Shanghai", habit_id: "h-read", detail: {}, created_at: "2026-11-25T16:00:00Z" },
        { id: "a2", child_id: "c1", kind: "streak", amount: 2, reason: "连续", related_id: null, rule_id: "sr-1", period_day: "2026-11-26", timezone: "Asia/Shanghai", habit_id: "h-read", detail: {}, created_at: "2026-11-26T16:00:00Z" },
        { id: "a3", child_id: "c1", kind: "reversal", amount: -2, reason: "撤销", related_id: "a2", rule_id: "sr-1", period_day: "2026-11-26", timezone: "Asia/Shanghai", habit_id: "h-read", detail: {}, created_at: "2026-11-26T17:00:00Z" },
      ],
    });
    const statusNotCapped = habitStreakStatus(reversedCapDash, "c1", habit, "2026-11-29", "2026-11-29");
    expect(statusNotCapped?.weeklyAwarded).toBe(14);
    expect(statusNotCapped?.weeklyCap).toBe(STREAK_WEEKLY_CAP);
    expect(statusNotCapped?.weeklyCapped).toBe(false);
    expect(statusNotCapped?.todayAward).toBe(1);

    const pillSrc = readFileSync(join(process.cwd(), "app/habit-streak-pill.tsx"), "utf8");
    expect(pillSrc).toContain("habit-streak-pips");
    expect(pillSrc).toContain("is-milestone-dot");
    expect(pillSrc).toContain("habit-streak-overflow");
    expect(pillSrc).toContain("speakChildFeedback(STREAK_ALMOST_VOICE)");

    const sql062 = readFileSync(join(process.cwd(), "db/062_custom_badges_and_streak_boost.sql"), "utf8");
    expect(sql062).toContain("greatest(0, 15 - used)");
    expect(sql062).toContain("WHEN n >= 3 THEN 1");
    expect(sql062).toContain("% 7 = 0 THEN 2");
  });
});

describe("feature matrix: custom growth badges (S/SS/SSS, 10 templates, BadgeWall, voice cues)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("validates all 10 custom badge templates, S/SS/SSS star ranks, artwork coverage, and voice provenance WAVs", () => {
    expect(CUSTOM_BADGE_TEMPLATES).toHaveLength(10);
    expect(CUSTOM_BADGE_RANK_LIST).toHaveLength(3);
    expect(starsForCustomBadgeRank("S")).toBe(5);
    expect(starsForCustomBadgeRank("SS")).toBe(10);
    expect(starsForCustomBadgeRank("SSS")).toBe(15);
    expect(findCustomBadgeTemplate("unknown_key").key).toBe("warm_guardian");

    for (const phrase of [CUSTOM_BADGE_AWARDED_VOICE, STREAK_ALMOST_VOICE, BADGE_UNLOCKED_VOICE, RULE_STREAK_TEXT]) {
      const audioPath = CHILD_AUDIO[phrase];
      expect(audioPath).toMatch(/^\/audio\/child-v\d+\/.+\.wav$/);
      expect(existsSync(join(process.cwd(), "public", audioPath))).toBe(true);
    }

    const artSrc = readFileSync(join(process.cwd(), "app/custom-badge-art.tsx"), "utf8");
    for (const tpl of CUSTOM_BADGE_TEMPLATES) {
      expect(artSrc).toContain(`"${tpl.key}"`);
    }
    const modalSrc = readFileSync(join(process.cwd(), "app/custom-badge-modal.tsx"), "utf8");
    expect(modalSrc).toContain("custom_badge_award");
    expect(modalSrc).toContain("CUSTOM_BADGE_AWARDED_VOICE");
  });

  it("computes permanent + custom badge states and seeds/detects newly unlocked badges cleanly", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });

    expect(detectNewlyUnlockedBadges("c1", ["earned_10"])).toEqual([]);
    expect(JSON.parse(store.get(SEEN_BADGES_STORAGE_KEY) || "{}").c1).toEqual(["earned_10"]);
    expect(detectNewlyUnlockedBadges("c1", ["earned_10", "streak_3"])).toEqual(["streak_3"]);

    const dash = makeDashboard({
      star_balances: { c1: 35, c2: 0 },
      custom_badges: [
        {
          id: "cb1",
          child_id: "c1",
          badge_key: "warm_guardian",
          title: "照顾生病的妹妹",
          note: "主动帮忙拿温水",
          rank: "SSS",
          stars: 15,
          created_at: "2026-11-29T05:00:00Z",
        },
      ],
      star_ledger: [
        { id: "l1", child_id: "c1", amount: 15, source_type: "custom_badge", source_id: "cb1", created_at: "2026-11-29T05:00:00Z", posting_seq: 1, balance_before: 20, balance_after: 35 },
      ],
    });

    expect(lifetimeEarnedStars(dash, "c1")).toBe(15);
    expect(computeChildBadges(dash, "c1", "2026-11-29").unlockedCount).toBe(1);

    const wallSrc = readFileSync(join(process.cwd(), "app/badge-wall.tsx"), "utf8");
    expect(wallSrc).toContain("customBadges");
    expect(wallSrc).toContain("CustomBadgeArt");
    expect(wallSrc).toContain("CustomBadgeRankTag");
  });
});
