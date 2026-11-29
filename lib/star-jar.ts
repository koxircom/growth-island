import type { Reward } from "./model";
import { childRewards } from "./reward-shelf";

export const JAR_TAP_VOICE = "星星罐越来越满啦，每一颗都是你认真攒出来的哦！";
export const PINNED_WISH_STORAGE_KEY = "growth-island-pinned-wish-v1";
export const PINNED_WISH_EVENT = "island-pinned-wish-changed";

export type StarJarBreakdown = {
  total: number;
  bigGems: number;
  smallStars: number;
  visualGems: number;
  overflowGems: number;
  fillPercent: number;
};

export function starJarBreakdown(balanceStars: number): StarJarBreakdown {
  const total = Number.isFinite(balanceStars) ? Math.max(0, Math.floor(balanceStars)) : 0;
  const bigGems = Math.floor(total / 10);
  const smallStars = total % 10;
  const visualGems = Math.min(10, bigGems);
  const overflowGems = Math.max(0, bigGems - visualGems);
  const fillPercent = total === 0 ? 0 : Math.min(100, Math.max(8, Math.round((total / 100) * 100)));
  return { total, bigGems, smallStars, visualGems, overflowGems, fillPercent };
}

export type ResolvedWishTarget = {
  reward: Reward;
  isPinned: boolean;
  gap: number;
  progressPct: number;
  ready: boolean;
};

export function resolveWishTarget(
  rewards: Reward[],
  childId: string,
  available: number,
  pinnedRewardId: string | null,
): ResolvedWishTarget | null {
  const list = childRewards(rewards, childId);
  if (!list.length) return null;
  const sorted = list.slice().sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name));
  const pinned = pinnedRewardId ? list.find((r) => r.id === pinnedRewardId) : undefined;
  const fallback = sorted.find((r) => r.cost > available) || sorted[0];
  const reward = pinned || fallback;
  const safeAvail = Number.isFinite(available) ? Math.max(0, available) : 0;
  const cost = Math.max(1, Number(reward.cost) || 1);
  const gap = Math.max(0, cost - safeAvail);
  const progressPct = Math.min(100, Math.round((safeAvail / cost) * 100));
  return {
    reward,
    isPinned: Boolean(pinned),
    gap,
    progressPct,
    ready: gap === 0,
  };
}

function readAllPinned(): Record<string, string> {
  try {
    const raw = globalThis.localStorage?.getItem(PINNED_WISH_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
  } catch {
    // Ignore storage read issues.
  }
  return {};
}

export function getPinnedWishId(childId: string): string | null {
  if (!childId) return null;
  const map = readAllPinned();
  return typeof map[childId] === "string" && map[childId] ? map[childId] : null;
}

export function setPinnedWishId(childId: string, rewardId: string | null): void {
  if (!childId) return;
  const map = readAllPinned();
  if (rewardId) map[childId] = rewardId;
  else delete map[childId];
  try {
    globalThis.localStorage?.setItem(PINNED_WISH_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage write issues.
  }
  try {
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new CustomEvent(PINNED_WISH_EVENT, { detail: { childId, rewardId } }));
    }
  } catch {
    // Ignore dispatch issues.
  }
}
