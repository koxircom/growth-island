export type HabitCheckButtonState =
  | {
      mode: "checkin";
      label: string;
      isPartial: boolean;
      ariaLabel: string;
    }
  | {
      mode: "undo_all";
      tone: "awaiting" | "done";
      label: string;
      ariaLabel: string;
    };

/** Computes the single action/status button state for single- and multi-count habits. */
export function resolveHabitCheckButtonState({
  name,
  targetCount,
  approvedCount,
  pendingCount,
}: {
  name: string;
  targetCount: number;
  approvedCount: number;
  pendingCount: number;
}): HabitCheckButtonState {
  const safeTarget = Math.max(1, Math.floor(Number(targetCount) || 1));
  const safeApproved = Math.max(0, Math.floor(Number(approvedCount) || 0));
  const safePending = Math.max(0, Math.floor(Number(pendingCount) || 0));
  const totalCount = safeApproved + safePending;
  const finished = safeApproved >= safeTarget;

  if (totalCount < safeTarget) {
    const isPartial = totalCount > 0;
    return {
      mode: "checkin",
      label: isPartial ? `打卡 ${totalCount}/${safeTarget}` : "去打卡",
      isPartial,
      ariaLabel: isPartial
        ? `继续打卡${name}（已完成 ${totalCount}/${safeTarget} 次）`
        : `去打卡${name}`,
    };
  }

  if (safePending > 0 && !finished) {
    return {
      mode: "undo_all",
      tone: "awaiting",
      label: "待确认",
      ariaLabel: `待确认，点击撤销今日打卡：${name}`,
    };
  }

  return {
    mode: "undo_all",
    tone: "done",
    label: "已打卡",
    ariaLabel:
      safeTarget > 1
        ? `已打卡（${safeApproved}/${safeTarget}），点击撤销今日打卡：${name}`
        : `已打卡，点击撤销最近一次：${name}`,
  };
}
