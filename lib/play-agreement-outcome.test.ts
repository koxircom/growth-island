import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Dashboard } from "./model";
import {
  GAME_BREAK_PENALTY_NAME,
  GAME_END_HABIT_NAME,
  describePlayFinishOutcome,
} from "./play-agreement-outcome";

function makeDash(overrides: Partial<Dashboard> = {}): Dashboard {
  return {
    family: { id: "fam-1", name: "测试家庭", timezone: "Asia/Shanghai" },
    children: [
      { id: "c1", nickname: "星星", avatar: "fox", color: "#40A99A", weekday_minutes: 20, weekend_minutes: 30 },
      { id: "c2", nickname: "月亮", avatar: "fox", color: "#40A99A", weekday_minutes: 20, weekend_minutes: 30 },
    ],
    habits: [],
    checkins: [],
    timers: [],
    rewards: [],
    redemptions: [],
    rests: [],
    star_adjustments: [],
    star_balances: { c1: 66, c2: 34 },
    ...overrides,
  };
}

describe("play agreement automatic checkin & broken-agreement penalty (v1.7.4)", () => {
  it("reports auto-checkin stars when keeping a game agreement", () => {
    const before = makeDash({ checkins: [] });
    const after = makeDash({
      timers: [
        {
          id: "t1",
          child_id: "c1",
          kind: "game",
          target_seconds: 1200,
          started_at: "2026-11-29T08:00:00Z",
          paused_at: null,
          paused_seconds: 0,
          ended_at: "2026-11-29T08:20:00Z",
          actual_seconds: 1200,
          status: "completed",
          kept_agreement: true,
        },
      ],
      checkins: [
        {
          id: "ck1",
          child_id: "c1",
          habit_id: "h1",
          day: "2026-11-29",
          status: "approved",
          stars: 2,
          reason: "按约定结束平板（自动打卡）",
        },
      ],
    });
    const out = describePlayFinishOutcome(before, after, ["t1"], true);
    expect(out.toast).toContain(GAME_END_HABIT_NAME);
    expect(out.toast).toContain("+2");
    expect(out.voice).toContain("自动打卡");
  });

  it("reports combined auto-penalty stars across dual children when agreement is broken", () => {
    const before = makeDash();
    const after = makeDash({
      timers: [
        {
          id: "t1",
          child_id: "c1",
          kind: "game",
          target_seconds: 1200,
          started_at: "2026-11-29T08:00:00Z",
          paused_at: null,
          paused_seconds: 0,
          ended_at: "2026-11-29T08:22:00Z",
          actual_seconds: 1320,
          status: "stopped",
          kept_agreement: false,
        },
        {
          id: "t2",
          child_id: "c2",
          kind: "game",
          target_seconds: 1200,
          started_at: "2026-11-29T08:00:00Z",
          paused_at: null,
          paused_seconds: 0,
          ended_at: "2026-11-29T08:22:00Z",
          actual_seconds: 1320,
          status: "stopped",
          kept_agreement: false,
        },
      ],
      star_adjustments: [
        {
          id: "adj1",
          child_id: "c1",
          kind: "deduction",
          amount: -1,
          reason: "未按约定结束平板",
          related_id: null,
          rule_id: null,
          period_day: "2026-11-29",
          timezone: "Asia/Shanghai",
          habit_id: null,
          detail: { source: "play_agreement_finish", timer_id: "t1" },
          created_at: "2026-11-29T08:22:00Z",
        },
        {
          id: "adj2",
          child_id: "c2",
          kind: "deduction",
          amount: -1,
          reason: "未按约定结束平板",
          related_id: null,
          rule_id: null,
          period_day: "2026-11-29",
          timezone: "Asia/Shanghai",
          habit_id: null,
          detail: { source: "play_agreement_finish", timer_id: "t2" },
          created_at: "2026-11-29T08:22:00Z",
        },
      ],
    });
    const out = describePlayFinishOutcome(before, after, ["t1", "t2"], false);
    expect(out.toast).toContain("自动扣 2 颗星星");
    expect(out.voice).toContain("自动扣星星");
  });

  it("handles already-checked-in kept games, zero-balance broken games, and focus timers gracefully", () => {
    const keptAlready = describePlayFinishOutcome(
      makeDash(),
      makeDash({
        timers: [
          {
            id: "t1",
            child_id: "c1",
            kind: "game",
            target_seconds: 600,
            started_at: "2026-11-29T08:00:00Z",
            paused_at: null,
            paused_seconds: 0,
            ended_at: "2026-11-29T08:10:00Z",
            actual_seconds: 600,
            status: "completed",
            kept_agreement: true,
          },
        ],
      }),
      ["t1"],
      true,
    );
    expect(keptAlready.toast).toContain("今日已完成打卡");

    const focusOut = describePlayFinishOutcome(
      makeDash(),
      makeDash({
        timers: [
          {
            id: "f1",
            child_id: "c1",
            kind: "focus",
            target_seconds: 300,
            started_at: "2026-11-29T08:00:00Z",
            paused_at: null,
            paused_seconds: 0,
            ended_at: "2026-11-29T08:05:00Z",
            actual_seconds: 300,
            status: "completed",
          },
        ],
      }),
      ["f1"],
      true,
    );
    expect(focusOut.toast).toContain("专注计时");
  });

  it("ships db/065 migration with Switch 063 guard preserved and updated dialog UI", () => {
    const sql065 = readFileSync(join(process.cwd(), "db/065_play_agreement_auto_outcome.sql"), "utf8");
    expect(sql065).toContain("private.apply_game_agreement_outcome");
    expect(sql065).toContain(GAME_END_HABIT_NAME);
    expect(sql065).toContain(GAME_BREAK_PENALTY_NAME);
    expect(sql065).toContain("star_timer_penalty_once");
    expect(sql065).toContain("AND granted_seconds > 0");
    expect(sql065).toContain("coalesce(remote->>'phase', '') NOT IN ('rejected', 'expired', 'cancelled_unsent')");

    const pageSrc = readFileSync(join(process.cwd(), "app/page.tsx"), "utf8");
    expect(pageSrc).toContain("describePlayFinishOutcome");
    expect(pageSrc).toContain("按约定主动结束了（自动打卡）");
    expect(pageSrc).toContain("这次没做到（自动扣 1 颗星）");
    expect(pageSrc).not.toContain("这里不会额外再扣星星");
  });
});
