import { balanceStarDays } from "./balance-trend";
import { ledgerVisibleForChild } from "./earned-stars";
import { balance, type Dashboard, localDay, offsetDay } from "./model";

export const BADGE_UNLOCKED_VOICE = "恭喜你点亮新徽章啦，这是属于你的闪亮成长纪念！";
export const ALTITUDE_CLIMB_VOICE = "哇，你已经爬上新的成长高度啦，继续一步一步向前走吧！";
export const SEEN_BADGES_STORAGE_KEY = "growth-island-seen-badges-v1";

export type IslandBadge = {
  id: string;
  category: "stars" | "streak" | "vault";
  islandTitle: string;
  minecraftTitle: string;
  islandDesc: string;
  minecraftDesc: string;
  iconKey: string;
  unlocked: boolean;
  progressText: string;
  progressPct: number;
};

function totalGrossEarnedAllTime(data: Dashboard, childId: string): number {
  const ledger = (data.star_ledger || []).filter((row) => row.child_id === childId);
  const undo = new Map<string, number>();
  for (const row of ledger) {
    if (row.source_type === "undo" && Number(row.amount) < 0) {
      undo.set(row.source_id, (undo.get(row.source_id) || 0) + Number(row.amount));
    }
  }
  const reversedGrants = new Set(
    (data.manual_star_grants || []).filter((g) => g.child_id === childId && g.reversed_at).map((g) => g.id),
  );
  const reversedAdjustments = new Set(
    (data.star_adjustments || [])
      .filter((a) => a.child_id === childId && a.kind === "reversal" && a.related_id)
      .map((a) => a.related_id),
  );
  const adjKinds = new Map(
    (data.star_adjustments || []).filter((a) => a.child_id === childId).map((a) => [a.id, a.kind]),
  );

  let total = 0;
  for (const row of ledger) {
    const raw = Number(row.amount);
    if (raw <= 0) continue;
    if (row.source_type === "checkin") {
      total += Math.max(0, raw + (undo.get(row.source_id) || 0));
    } else if (row.source_type === "manual_bonus" && !reversedGrants.has(row.source_id)) {
      total += raw;
    } else if (
      row.source_type === "star_fishing" ||
      row.source_type === "custom_badge" ||
      ((row.source_type === "star_streak" ||
        row.source_type === "star_savings" ||
        (row.source_type === "star_adjustment" &&
          (adjKinds.get(row.source_id) === "streak" || adjKinds.get(row.source_id) === "savings"))) &&
        !reversedAdjustments.has(row.source_id))
    ) {
      total += raw;
    }
  }
  return total;
}

function maxActiveStreakDays(data: Dashboard, childId: string): number {
  const activeDays = new Set<string>();
  for (const c of data.checkins || []) {
    if (c.child_id === childId && c.status === "approved") activeDays.add(c.day);
  }
  if (!activeDays.size) return 0;
  const sorted = [...activeDays].sort();
  let best = 1;
  let run = 1;
  for (let i = 1; i < sorted.length; i++) {
    if (offsetDay(sorted[i - 1], 1) === sorted[i]) {
      run += 1;
      if (run > best) best = run;
    } else {
      run = 1;
    }
  }
  return best;
}

function peakHistoricalBalance(data: Dashboard, childId: string, today: string): number {
  const current = Math.max(0, balance(data, childId));
  const trend = balanceStarDays(data, childId, today, 120);
  if (!trend.reason && trend.points.length) {
    return Math.max(current, ...trend.points.map((p) => Number(p.balance) || 0));
  }
  const rows = (data.star_ledger || [])
    .filter((r) => r.child_id === childId)
    .slice()
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  let running = 0;
  let peak = current;
  for (const r of rows) {
    running += Number(r.amount) || 0;
    if (running > peak) peak = running;
  }
  return peak;
}

export function lifetimeEarnedStars(data: Dashboard, childId: string): number {
  if (!ledgerVisibleForChild(data.ledger_read_scope, childId)) return 0;
  return totalGrossEarnedAllTime(data, childId);
}

export function computeChildBadges(
  data: Dashboard,
  childId: string,
  today: string,
): { visible: boolean; badges: IslandBadge[]; unlockedCount: number; totalCount: number } {
  const visible = ledgerVisibleForChild(data.ledger_read_scope, childId);
  if (!visible) {
    return { visible: false, badges: [], unlockedCount: 0, totalCount: 10 };
  }

  const totalEarned = totalGrossEarnedAllTime(data, childId);
  const peakBalance = peakHistoricalBalance(data, childId, today);
  const activeRun = maxActiveStreakDays(data, childId);
  const reversedIds = new Set(
    (data.star_adjustments || [])
      .filter((a) => a.child_id === childId && a.kind === "reversal" && a.related_id)
      .map((a) => a.related_id as string),
  );
  const validAdjustments = (data.star_adjustments || []).filter(
    (a) => a.child_id === childId && !reversedIds.has(a.id),
  );

  const hasStreak3 = validAdjustments.some(
    (a) => a.kind === "streak" && (Number(a.detail?.consecutive) >= 3 || Number(a.amount) >= 1),
  );
  const hasStreak7 = validAdjustments.some(
    (a) => a.kind === "streak" && (Number(a.detail?.consecutive) >= 7 || Number(a.amount) >= 2),
  );
  const savingsCount = validAdjustments.filter((a) => a.kind === "savings" && Number(a.amount) > 0).length;
  const approvedOrPendingRedemptions = (data.redemptions || []).filter(
    (r) => r.child_id === childId && !r.cancelled_at && r.status !== "rejected" && r.status !== "cancelled",
  ).length;

  const pct = (cur: number, target: number) => Math.min(100, Math.round((Math.min(cur, target) / target) * 100));

  const badges: IslandBadge[] = [
    {
      id: "earned_10",
      category: "stars",
      iconKey: "camp",
      islandTitle: "小岛新居民",
      minecraftTitle: "木斧开荒者",
      islandDesc: "累计获得满 10 颗星星",
      minecraftDesc: "累计收获满 10 颗方块星",
      unlocked: totalEarned >= 10,
      progressText: `${Math.min(totalEarned, 10)} / 10 星`,
      progressPct: pct(totalEarned, 10),
    },
    {
      id: "earned_50",
      category: "stars",
      iconKey: "treehouse",
      islandTitle: "树屋建造师",
      minecraftTitle: "铁镐采矿手",
      islandDesc: "累计获得满 50 颗星星",
      minecraftDesc: "累计收获满 50 颗方块星",
      unlocked: totalEarned >= 50,
      progressText: `${Math.min(totalEarned, 50)} / 50 星`,
      progressPct: pct(totalEarned, 50),
    },
    {
      id: "earned_100",
      category: "stars",
      iconKey: "lighthouse",
      islandTitle: "灯塔守望者",
      minecraftTitle: "红石工程师",
      islandDesc: "累计获得满 100 颗星星",
      minecraftDesc: "累计收获满 100 颗方块星",
      unlocked: totalEarned >= 100,
      progressText: `${Math.min(totalEarned, 100)} / 100 星`,
      progressPct: pct(totalEarned, 100),
    },
    {
      id: "earned_200",
      category: "stars",
      iconKey: "castle",
      islandTitle: "星空航海家",
      minecraftTitle: "钻石大建造师",
      islandDesc: "累计获得满 200 颗星星",
      minecraftDesc: "累计收获满 200 颗方块星",
      unlocked: totalEarned >= 200,
      progressText: `${Math.min(totalEarned, 200)} / 200 星`,
      progressPct: pct(totalEarned, 200),
    },
    {
      id: "streak_3",
      category: "streak",
      iconKey: "spark",
      islandTitle: "三日小火苗",
      minecraftTitle: "点亮红石火把",
      islandDesc: "首次拿到习惯连续 3 天奖励",
      minecraftDesc: "首次触发连续 3 天红石奖励",
      unlocked: hasStreak3,
      progressText: hasStreak3 ? "已点亮" : "连做 3 天解锁",
      progressPct: hasStreak3 ? 100 : 0,
    },
    {
      id: "streak_7",
      category: "streak",
      iconKey: "crown",
      islandTitle: "七日小达人",
      minecraftTitle: "七日附魔大师",
      islandDesc: "达成单个习惯连续 7 天奖励",
      minecraftDesc: "达成单个任务连续 7 天满级奖励",
      unlocked: hasStreak7,
      progressText: hasStreak7 ? "已点亮" : hasStreak3 ? "冲刺 7 天中" : "连做 7 天解锁",
      progressPct: hasStreak7 ? 100 : hasStreak3 ? 45 : 0,
    },
    {
      id: "active_week",
      category: "streak",
      iconKey: "sun",
      islandTitle: "一周活跃小太阳",
      minecraftTitle: "全勤日光感应器",
      islandDesc: "连续 7 天每天都有确认打卡",
      minecraftDesc: "连续 7 天每天都有确认记录",
      unlocked: activeRun >= 7,
      progressText: `${Math.min(activeRun, 7)} / 7 天`,
      progressPct: pct(activeRun, 7),
    },
    {
      id: "first_savings",
      category: "vault",
      iconKey: "vault",
      islandTitle: "小小存星银行家",
      minecraftTitle: "金锭管家",
      islandDesc: "第一次领到周一存星利息",
      minecraftDesc: "首次领到周一黄金宝箱利息",
      unlocked: savingsCount > 0,
      progressText: savingsCount > 0 ? `已领 ${savingsCount} 次` : "周一结算解锁",
      progressPct: savingsCount > 0 ? 100 : 0,
    },
    {
      id: "vault_60",
      category: "vault",
      iconKey: "diamond",
      islandTitle: "六十星大蓄水池",
      minecraftTitle: "登上钻石高台",
      islandDesc: "星星余额曾达到 60 颗及以上",
      minecraftDesc: "余额曾登上 60 星红石高塔",
      unlocked: peakBalance >= 60,
      progressText: `${Math.min(peakBalance, 60)} / 60 星`,
      progressPct: pct(peakBalance, 60),
    },
    {
      id: "first_wish",
      category: "vault",
      iconKey: "gift",
      islandTitle: "第一份小愿望",
      minecraftTitle: "村庄首单交易",
      islandDesc: "成功兑换过至少 1 次喜欢的奖励",
      minecraftDesc: "完成过至少 1 次村庄奖励兑换",
      unlocked: approvedOrPendingRedemptions > 0,
      progressText: approvedOrPendingRedemptions > 0 ? "已完成" : "待兑换解锁",
      progressPct: approvedOrPendingRedemptions > 0 ? 100 : 0,
    },
  ];

  // Keep reference to today in case of future time-bound checks
  void localDay;
  const unlockedCount = badges.filter((b) => b.unlocked).length;
  return { visible: true, badges, unlockedCount, totalCount: badges.length };
}

function readSeenBadgesMap(): Record<string, string[]> {
  try {
    const raw = globalThis.localStorage?.getItem(SEEN_BADGES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, string[]>;
    }
  } catch {
    // Ignore storage read issues.
  }
  return {};
}

function writeSeenBadgesMap(map: Record<string, string[]>): void {
  try {
    globalThis.localStorage?.setItem(SEEN_BADGES_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage write issues.
  }
}

/** Seeds silently on the very first visit for a child so historical badges never spam modals;
 * on subsequent updates returns genuinely newly unlocked badge IDs.
 */
export function detectNewlyUnlockedBadges(childId: string, unlockedIds: string[]): string[] {
  if (!childId) return [];
  const map = readSeenBadgesMap();
  const seenList = map[childId];
  if (!Array.isArray(seenList)) {
    map[childId] = unlockedIds;
    writeSeenBadgesMap(map);
    return [];
  }
  const seenSet = new Set(seenList);
  const fresh = unlockedIds.filter((id) => !seenSet.has(id));
  if (fresh.length > 0) {
    map[childId] = [...new Set([...seenList, ...unlockedIds])];
    writeSeenBadgesMap(map);
  }
  return fresh;
}
