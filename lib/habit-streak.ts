import { ledgerVisibleForChild } from "./earned-stars";
import { countFor, type Dashboard, type Habit, offsetDay, scheduled, weekday } from "./model";
import { serverClock } from "./server-clock";
import { activeStarRule } from "./star-rules";

export const STREAK_ALMOST_VOICE = "太棒啦，再坚持一天就能拿到连续奖励紫星咯！";
export const STREAK_WEEKLY_CAP = 15;
export const STREAK_MAX_VISIBLE_DOTS = 14;

export type HabitStreakStatus = {
  tracked: boolean;
  consecutive: number;
  doneToday: boolean;
  totalDots: number;
  litDots: number;
  overflowDays: number;
  cycleTarget: number;
  cycleFilled: number;
  remaining: number;
  todayAward: 0 | 1 | 2;
  nextAward: 1 | 2;
  milestoneHitToday: boolean;
  weeklyAwarded: number;
  weeklyCap: number;
  weeklyCapped: boolean;
};

type SettledHabitEntry = {
  habit_id?: string;
  consecutive?: number;
};

export function habitStreakStatus(
  data: Dashboard,
  childId: string,
  habit: Habit,
  day: string,
  today: string,
  now = new Date(serverClock.now() ?? Date.parse(`${today}T12:00:00Z`)),
): HabitStreakStatus | null {
  if (day !== today) return null;
  if (!ledgerVisibleForChild(data.ledger_read_scope, childId)) return null;
  const rule = activeStarRule(data, childId, "day", now);
  if (!rule?.streak_enabled || !rule.habit_ids.includes(habit.id)) return null;

  const isRestToday = (data.rests || []).some((r) => r.child_id === childId && r.day === today);
  if (isRestToday) return null;

  const transitions = (data.star_rule_transitions || [])
    .filter((t) => t.child_id === childId)
    .map((t) => t.new_day_start)
    .sort();
  const minEpochDay = transitions.at(-1) || "";

  const settlements = (data.star_settlements || [])
    .filter((s) => s.child_id === childId && s.kind === "day" && s.period_day < today)
    .sort((a, b) => b.period_day.localeCompare(a.period_day));

  let settledConsecutive = 0;
  for (const row of settlements) {
    if (minEpochDay && row.period_day < minEpochDay) break;
    const detail = row.detail as { enabled?: boolean; habits?: SettledHabitEntry[] } | undefined;
    if (detail?.enabled === false) break;
    const match = Array.isArray(detail?.habits)
      ? detail.habits.find((entry) => entry.habit_id === habit.id)
      : undefined;
    if (match) {
      settledConsecutive = Math.max(0, Number(match.consecutive) || 0);
      break;
    }
  }

  const approvedToday = countFor(data, habit.id, today);
  const doneToday = scheduled(habit, today) && approvedToday >= habit.target_count;
  const consecutive = settledConsecutive + (doneToday ? 1 : 0);

  const isoDow = weekday(today) || 7;
  const weekStart = offsetDay(today, 1 - isoDow);
  const weekEnd = offsetDay(weekStart, 6);
  const reversedIds = new Set(
    (data.star_adjustments || [])
      .filter((a) => a.child_id === childId && a.kind === "reversal" && a.related_id)
      .map((a) => a.related_id as string),
  );
  const weeklyAwarded = (data.star_adjustments || [])
    .filter(
      (a) =>
        a.child_id === childId &&
        a.kind === "streak" &&
        !reversedIds.has(a.id) &&
        a.period_day >= weekStart &&
        a.period_day <= weekEnd,
    )
    .reduce((sum, a) => sum + Math.max(0, Number(a.amount) || 0), 0);

  const weeklyCapped = weeklyAwarded >= STREAK_WEEKLY_CAP;

  // Match db/062_custom_badges_and_streak_boost.sql:
  // Day 3+ awards +1★ daily, every 7th day awards +2★, weekly cap 15★.
  const totalDots =
    consecutive < 3 ? 3 : Math.min(STREAK_MAX_VISIBLE_DOTS, consecutive + (doneToday ? 0 : 1));
  const litDots = Math.min(STREAK_MAX_VISIBLE_DOTS, consecutive);
  const overflowDays = Math.max(0, consecutive - STREAK_MAX_VISIBLE_DOTS);

  const milestoneHitToday = doneToday && consecutive >= 3 && !weeklyCapped;
  const todayAward: 0 | 1 | 2 = milestoneHitToday ? (consecutive % 7 === 0 ? 2 : 1) : 0;

  const remaining = !doneToday
    ? consecutive === 0
      ? 3
      : consecutive === 1
        ? 2
        : 1
    : consecutive === 1
      ? 2
      : 1;

  const upcomingTargetDay = consecutive < 3 ? 3 : consecutive + 1;
  const nextAward: 1 | 2 = upcomingTargetDay >= 7 && upcomingTargetDay % 7 === 0 ? 2 : 1;

  return {
    tracked: true,
    consecutive,
    doneToday,
    totalDots,
    litDots,
    overflowDays,
    cycleTarget: totalDots,
    cycleFilled: litDots,
    remaining,
    todayAward,
    nextAward,
    milestoneHitToday,
    weeklyAwarded,
    weeklyCap: STREAK_WEEKLY_CAP,
    weeklyCapped,
  };
}
