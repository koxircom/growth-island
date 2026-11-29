"use client";

import { Flame, Volume2 } from "lucide-react";
import { speakChildFeedback } from "@/lib/child-voice";
import { habitStreakStatus, STREAK_ALMOST_VOICE } from "@/lib/habit-streak";
import type { Dashboard, Habit } from "@/lib/model";
import { useTheme } from "./theme-provider";

export function HabitStreakPill({
  data,
  childId,
  habit,
  day,
  today,
}: {
  data: Dashboard;
  childId: string;
  habit: Habit;
  day: string;
  today: string;
}) {
  const { theme } = useTheme();
  const status = habitStreakStatus(data, childId, habit, day, today);
  if (!status) return null;

  const pips = Array.from({ length: status.totalDots }, (_, idx) => ({
    filled: idx < status.litDots,
    milestone: (idx + 1) % 7 === 0,
  }));

  let text = "连做 3 天起每日奖 1 星，第 7 天奖 2 星";
  if (status.milestoneHitToday) {
    text = `今日达成连做 ${status.consecutive} 天 · +${status.todayAward} 紫星 ✨`;
  } else if (status.weeklyCapped && status.consecutive >= 3) {
    text = `已连做 ${status.consecutive} 天（本周连续奖励 ${status.weeklyCap} 星已领满）`;
  } else if (status.doneToday) {
    text =
      status.consecutive >= 3
        ? `已连做 ${status.consecutive} 天 · 明天完成奖 +${status.nextAward} 紫星`
        : `已连做 ${status.consecutive} 天 · 再坚持 ${status.remaining} 天领 +${status.nextAward} 紫星`;
  } else if (status.remaining === 1) {
    text = `已连做 ${status.consecutive} 天 · 今天完成奖 +${status.nextAward} 紫星！`;
  } else if (status.consecutive > 0) {
    text = `已连做 ${status.consecutive} 天 · 距 +${status.nextAward} 紫星差 ${status.remaining} 天`;
  }

  const almostReady = !status.doneToday && status.remaining === 1 && !status.weeklyCapped;

  return (
    <div
      className={`habit-streak-pill${almostReady ? " is-almost" : ""}${status.milestoneHitToday ? " is-milestone" : ""}`}
      title={`${theme === "minecraft" ? "红石连击进度" : "连续打卡进度"}：${text}`}
      aria-label={`${theme === "minecraft" ? "红石连击进度" : "连续打卡进度"}：${text}`}
    >
      <span className="habit-streak-head">
        <Flame size={13} className="habit-streak-icon" aria-hidden="true" />
        <span className="habit-streak-pips" aria-hidden="true">
          {pips.map((pip, idx) => (
            <i
              key={idx}
              className={`${pip.filled ? "is-lit" : ""}${pip.milestone ? " is-milestone-dot" : ""}`.trim()}
            />
          ))}
        </span>
        {status.overflowDays > 0 && (
          <span className="habit-streak-overflow" aria-hidden="true">
            +{status.overflowDays}
          </span>
        )}
      </span>
      {almostReady && (
        <button
          type="button"
          className="habit-streak-voice"
          aria-label="听听连续打卡鼓励"
          title="点我听鼓励"
          onClick={(e) => {
            e.stopPropagation();
            speakChildFeedback(STREAK_ALMOST_VOICE);
          }}
        >
          <Volume2 size={13} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
