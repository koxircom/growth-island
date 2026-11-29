import { describe, expect, it } from "vitest";
import { resolveHabitCheckButtonState } from "./habit-check-button";

describe("single habit check button state", () => {
  it("handles single-count habits cleanly", () => {
    expect(
      resolveHabitCheckButtonState({
        name: "整理书包",
        targetCount: 1,
        approvedCount: 0,
        pendingCount: 0,
      }),
    ).toEqual({
      mode: "checkin",
      label: "去打卡",
      isPartial: false,
      ariaLabel: "去打卡整理书包",
    });

    expect(
      resolveHabitCheckButtonState({
        name: "整理书包",
        targetCount: 1,
        approvedCount: 1,
        pendingCount: 0,
      }),
    ).toEqual({
      mode: "undo_all",
      tone: "done",
      label: "已打卡",
      ariaLabel: "已打卡，点击撤销最近一次：整理书包",
    });

    expect(
      resolveHabitCheckButtonState({
        name: "整理书包",
        targetCount: 1,
        approvedCount: 0,
        pendingCount: 1,
      }),
    ).toEqual({
      mode: "undo_all",
      tone: "awaiting",
      label: "待确认",
      ariaLabel: "待确认，点击撤销今日打卡：整理书包",
    });
  });

  it("handles 2-count and 3-count habits in a single button across every stage", () => {
    expect(
      resolveHabitCheckButtonState({
        name: "不离开座位认真把饭吃完",
        targetCount: 2,
        approvedCount: 0,
        pendingCount: 0,
      }),
    ).toEqual({
      mode: "checkin",
      label: "去打卡",
      isPartial: false,
      ariaLabel: "去打卡不离开座位认真把饭吃完",
    });

    expect(
      resolveHabitCheckButtonState({
        name: "不离开座位认真把饭吃完",
        targetCount: 2,
        approvedCount: 1,
        pendingCount: 0,
      }),
    ).toEqual({
      mode: "checkin",
      label: "打卡 1/2",
      isPartial: true,
      ariaLabel: "继续打卡不离开座位认真把饭吃完（已完成 1/2 次）",
    });

    expect(
      resolveHabitCheckButtonState({
        name: "不离开座位认真把饭吃完",
        targetCount: 2,
        approvedCount: 0,
        pendingCount: 1,
      }),
    ).toEqual({
      mode: "checkin",
      label: "打卡 1/2",
      isPartial: true,
      ariaLabel: "继续打卡不离开座位认真把饭吃完（已完成 1/2 次）",
    });

    expect(
      resolveHabitCheckButtonState({
        name: "不离开座位认真把饭吃完",
        targetCount: 2,
        approvedCount: 2,
        pendingCount: 0,
      }),
    ).toEqual({
      mode: "undo_all",
      tone: "done",
      label: "已打卡",
      ariaLabel: "已打卡（2/2），点击撤销今日打卡：不离开座位认真把饭吃完",
    });

    expect(
      resolveHabitCheckButtonState({
        name: "不离开座位认真把饭吃完",
        targetCount: 2,
        approvedCount: 0,
        pendingCount: 2,
      }),
    ).toEqual({
      mode: "undo_all",
      tone: "awaiting",
      label: "待确认",
      ariaLabel: "待确认，点击撤销今日打卡：不离开座位认真把饭吃完",
    });

    expect(
      resolveHabitCheckButtonState({
        name: "喝水练习",
        targetCount: 3,
        approvedCount: 2,
        pendingCount: 0,
      }),
    ).toEqual({
      mode: "checkin",
      label: "打卡 2/3",
      isPartial: true,
      ariaLabel: "继续打卡喝水练习（已完成 2/3 次）",
    });

    expect(
      resolveHabitCheckButtonState({
        name: "喝水练习",
        targetCount: 3,
        approvedCount: 3,
        pendingCount: 0,
      }),
    ).toEqual({
      mode: "undo_all",
      tone: "done",
      label: "已打卡",
      ariaLabel: "已打卡（3/3），点击撤销今日打卡：喝水练习",
    });
  });
});
