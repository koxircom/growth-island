import { describe, expect, it } from "vitest";
import { habitStreakStatus, STREAK_ALMOST_VOICE, STREAK_WEEKLY_CAP } from "./habit-streak";
import type { Dashboard, Habit } from "./model";

const habit: Habit = {
  id: "h1",
  child_id: "c1",
  name: "阅读",
  icon: "book",
  color: "#4b8977",
  weekdays: [1, 2, 3, 4, 5, 6, 7],
  target_count: 1,
  target_minutes: 15,
  stars: 2,
  requires_approval: false,
  active: true,
};

function makeDash(overrides: Partial<Dashboard> = {}): Dashboard {
  return {
    family: { id: "f1", name: "家", timezone: "Asia/Shanghai" },
    children: [{ id: "c1", nickname: "老大", avatar: "bear", color: "#4b8977", weekday_minutes: 0, weekend_minutes: 0 }],
    habits: [habit],
    checkins: [],
    timers: [],
    rewards: [],
    redemptions: [],
    rests: [],
    star_rule_versions: [
      {
        id: "r1",
        child_id: "c1",
        revision: 1,
        epoch_id: "e1",
        timezone: "Asia/Shanghai",
        effective_day: "2026-11-01",
        effective_week: "2026-10-26",
        streak_enabled: true,
        savings_enabled: true,
        habit_ids: ["h1"],
      } as never,
    ],
    star_settlements: [],
    star_adjustments: [],
    star_rule_transitions: [],
    ledger_read_scope: { kind: "parent", child_id: null, channel_id: "p" },
    ...overrides,
  } as unknown as Dashboard;
}

describe("habitStreakStatus", () => {
  it("expands continuous dots past 3 days and awards +1 daily from Day 3 and +2 every 7th day", () => {
    const day0 = habitStreakStatus(makeDash(), "c1", habit, "2026-11-28", "2026-11-28");
    expect(day0).toMatchObject({ consecutive: 0, totalDots: 3, litDots: 0, remaining: 3, nextAward: 1, todayAward: 0 });

    const d2 = makeDash({
      star_settlements: [
        { id: "s1", child_id: "c1", kind: "day", period_day: "2026-11-27", detail: { enabled: true, habits: [{ habit_id: "h1", consecutive: 2 }] } } as never,
      ],
    });
    expect(habitStreakStatus(d2, "c1", habit, "2026-11-28", "2026-11-28")).toMatchObject({
      consecutive: 2,
      doneToday: false,
      totalDots: 3,
      litDots: 2,
      remaining: 1,
      nextAward: 1,
      milestoneHitToday: false,
    });

    const d3Done = makeDash({
      star_settlements: d2.star_settlements,
      checkins: [{ id: "chk1", habit_id: "h1", child_id: "c1", day: "2026-11-28", status: "approved", created_at: "2026-11-28T04:00:00Z" } as never],
    });
    expect(habitStreakStatus(d3Done, "c1", habit, "2026-11-28", "2026-11-28")).toMatchObject({
      consecutive: 3,
      doneToday: true,
      totalDots: 3,
      litDots: 3,
      todayAward: 1,
      milestoneHitToday: true,
    });

    const d4Pending = makeDash({
      star_settlements: [
        { id: "s1", child_id: "c1", kind: "day", period_day: "2026-11-27", detail: { enabled: true, habits: [{ habit_id: "h1", consecutive: 3 }] } } as never,
      ],
    });
    expect(habitStreakStatus(d4Pending, "c1", habit, "2026-11-28", "2026-11-28")).toMatchObject({
      consecutive: 3,
      doneToday: false,
      totalDots: 4,
      litDots: 3,
      remaining: 1,
      nextAward: 1,
    });

    const d4Done = makeDash({
      star_settlements: d4Pending.star_settlements,
      checkins: [{ id: "chk1", habit_id: "h1", child_id: "c1", day: "2026-11-28", status: "approved", created_at: "2026-11-28T04:00:00Z" } as never],
    });
    expect(habitStreakStatus(d4Done, "c1", habit, "2026-11-28", "2026-11-28")).toMatchObject({
      consecutive: 4,
      doneToday: true,
      totalDots: 4,
      litDots: 4,
      todayAward: 1,
      milestoneHitToday: true,
    });

    const d7Done = makeDash({
      star_settlements: [
        { id: "s1", child_id: "c1", kind: "day", period_day: "2026-11-27", detail: { enabled: true, habits: [{ habit_id: "h1", consecutive: 6 }] } } as never,
      ],
      checkins: [{ id: "chk1", habit_id: "h1", child_id: "c1", day: "2026-11-28", status: "approved", created_at: "2026-11-28T04:00:00Z" } as never],
    });
    expect(habitStreakStatus(d7Done, "c1", habit, "2026-11-28", "2026-11-28")).toMatchObject({
      consecutive: 7,
      totalDots: 7,
      litDots: 7,
      todayAward: 2,
      milestoneHitToday: true,
    });

    const d16Done = makeDash({
      star_settlements: [
        { id: "s1", child_id: "c1", kind: "day", period_day: "2026-11-27", detail: { enabled: true, habits: [{ habit_id: "h1", consecutive: 15 }] } } as never,
      ],
      checkins: [{ id: "chk1", habit_id: "h1", child_id: "c1", day: "2026-11-28", status: "approved", created_at: "2026-11-28T04:00:00Z" } as never],
    });
    expect(habitStreakStatus(d16Done, "c1", habit, "2026-11-28", "2026-11-28")).toMatchObject({
      consecutive: 16,
      totalDots: 14,
      litDots: 14,
      overflowDays: 2,
      todayAward: 1,
    });

    expect(STREAK_ALMOST_VOICE).toContain("紫星");
    expect(STREAK_WEEKLY_CAP).toBe(15);
  });

  it("resets streak across rule transitions and respects upgraded weekly 15-star cap", () => {
    const underCap = makeDash({
      star_adjustments: [
        { id: "a1", child_id: "c1", kind: "streak", amount: 14, period_day: "2026-11-25", created_at: "2026-11-25T16:00:00Z" } as never,
      ],
    });
    expect(habitStreakStatus(underCap, "c1", habit, "2026-11-28", "2026-11-28")).toMatchObject({
      weeklyAwarded: 14,
      weeklyCapped: false,
    });

    const cappedDash = makeDash({
      star_rule_transitions: [{ id: "t1", child_id: "c1", new_day_start: "2026-11-28" } as never],
      star_settlements: [
        { id: "s1", child_id: "c1", kind: "day", period_day: "2026-11-27", detail: { enabled: true, habits: [{ habit_id: "h1", consecutive: 5 }] } } as never,
      ],
      star_adjustments: [
        { id: "a1", child_id: "c1", kind: "streak", amount: 15, period_day: "2026-11-25", created_at: "2026-11-25T16:00:00Z" } as never,
      ],
    });
    expect(habitStreakStatus(cappedDash, "c1", habit, "2026-11-28", "2026-11-28")).toMatchObject({
      consecutive: 0,
      weeklyAwarded: 15,
      weeklyCapped: true,
      remaining: 3,
    });
  });
});
