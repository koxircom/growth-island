import type { Dashboard } from "./model";

export const GAME_END_HABIT_NAME = "到时间主动结束游戏";
export const GAME_BREAK_PENALTY_NAME = "未按约定结束游戏";

export type PlayFinishOutcome = {
  toast: string;
  voice: string;
};

/** Summarize automatic habit check-ins or star penalties produced by ending play/focus timers. */
export function describePlayFinishOutcome(
  before: Dashboard | null | undefined,
  after: Dashboard,
  timerIds: string[],
  requestedKept: boolean,
): PlayFinishOutcome {
  const idSet = new Set(timerIds.filter(Boolean));
  const finishedTimers = (after.timers || []).filter((t) => idSet.has(t.id));
  const gameTimers = finishedTimers.filter((t) => t.kind === "game");
  if (!gameTimers.length) {
    return {
      toast: "已结束并保存专注计时记录",
      voice: "这段时间已经记下啦，伸个懒腰吧。",
    };
  }

  const prevCheckinIds = new Set((before?.checkins || []).map((c) => c.id));
  const childIds = new Set(gameTimers.map((t) => t.child_id));
  const autoCheckins = (after.checkins || []).filter(
    (c) =>
      !prevCheckinIds.has(c.id) &&
      childIds.has(c.child_id) &&
      c.status !== "rejected" &&
      c.status !== "undone" &&
      ((c.reason || "").includes("自动打卡") || (c.reason || "").includes(GAME_END_HABIT_NAME)),
  );
  if (autoCheckins.length > 0) {
    const addedStars = autoCheckins.reduce((sum, c) => sum + Number(c.stars || 0), 0);
    return {
      toast:
        addedStars > 0
          ? `已按约定结束，自动打卡「${GAME_END_HABIT_NAME}」（+${addedStars} ★）！`
          : `已按约定结束，自动打卡「${GAME_END_HABIT_NAME}」！`,
      voice: `按约定主动结束啦，已经自动打卡「${GAME_END_HABIT_NAME}」哦！`,
    };
  }

  const prevAdjIds = new Set((before?.star_adjustments || []).map((a) => a.id));
  const autoPenalties = (after.star_adjustments || []).filter((a) => {
    if (prevAdjIds.has(a.id) || a.kind !== "deduction") return false;
    const tid = typeof a.detail?.timer_id === "string" ? a.detail.timer_id : "";
    return idSet.has(tid);
  });
  if (autoPenalties.length > 0) {
    const totalDeducted = autoPenalties.reduce((sum, a) => sum + Math.abs(Number(a.amount || 0)), 0);
    return {
      toast: `未按约定结束，已自动扣 ${totalDeducted} 颗星星。`,
      voice: "这次没有按约定结束，系统已自动扣星星，下次一起做到哦。",
    };
  }

  const allKept =
    gameTimers.every((t) => (t.kept_agreement ?? t.on_time ?? t.status === "completed") === true) &&
    requestedKept;
  if (allKept) {
    return {
      toast: `已按约定结束（「${GAME_END_HABIT_NAME}」今日已完成打卡）。`,
      voice: "按约定结束啦，真棒！",
    };
  }

  return {
    toast: "已记录未按约定结束。",
    voice: "这段时间已经记下啦，下次按约定结束哦。",
  };
}
