import { computeChildBadges, lifetimeEarnedStars } from "./badges";
import { ALTITUDE_MILESTONES, currentAltitudeInfo, type AltitudeMilestone } from "./balance-trend";
import {
  islandCatalogState,
  islandDisplayName,
  resolveIslandStyle,
  type IslandCatalogState,
  type IslandStyle,
} from "./island-style";
import { balance, countFor, habitCategory, progress, type Dashboard } from "./model";
import { childRewards, rewardStarGap } from "./reward-shelf";
import { THEME_COPY } from "./theme";
import { visibleChildHabits } from "./visible-child-habits";
import { buildWorldCharactersSummary, type OwnedCharacterRow, type WorldCharactersSummary } from "./world-characters";
import { buildWorldFishingSummary, type FishingCatchRow, type WorldFishingSummary } from "./world-fishing";
import { computeWorldTerritory, type WorldTerritorySummary } from "./world-territory";

export type WorldSummaryChild = {
  id: string;
  nickname: string;
  avatar: string;
  color: string;
};

export type WorldSummaryTask = {
  id: string;
  name: string;
  stars: number;
  doneCount: number;
  targetCount: number;
  completed: boolean;
  requiresApproval: boolean;
  category: "routine" | "occasional";
};

export type WorldSummaryReward = {
  id: string;
  name: string;
  cost: number;
  kind: "activity" | "device_time";
  affordable: boolean;
  gap: number;
};

export type WorldSummaryBadge = {
  id: string;
  title: string;
  desc: string;
  unlocked: boolean;
  progressText: string;
  progressPct: number;
};

export type WorldSummaryCustomBadge = {
  id: string;
  badgeKey: string;
  title: string;
  note: string;
  rank: "S" | "SS" | "SSS";
  stars: number;
  createdAt: string;
};

export type WorldIslandState = {
  style: IslandStyle;
  displayName: string;
  lifetime: number;
  catalog: IslandCatalogState;
};

export type WorldProgressInput = {
  peakBalance?: number;
  unlockedLevel?: number;
  autoFishingEnabled?: boolean;
};

export type WorldSummaryOptions = {
  worldProgress?: WorldProgressInput;
  fishingRows?: readonly FishingCatchRow[];
  characterRows?: readonly OwnedCharacterRow[];
};

export type WorldSummary = {
  familyName: string;
  today: string;
  viewerMode: "parent" | "family" | "child" | "locked";
  child: WorldSummaryChild;
  children: WorldSummaryChild[];
  balance: number;
  dailyGoal: {
    done: number;
    total: number;
    rate: number;
    rest: boolean;
  };
  tasks: WorldSummaryTask[];
  rewards: WorldSummaryReward[];
  altitude: {
    currentMilestone: AltitudeMilestone | null;
    currentName: string | null;
    nextMilestone: AltitudeMilestone | null;
    nextName: string | null;
    gapToNext: number;
    litBeacons: AltitudeMilestone[];
  };
  badges: {
    visible: boolean;
    unlockedCount: number;
    totalCount: number;
    items: WorldSummaryBadge[];
    customItems: WorldSummaryCustomBadge[];
  };
  island: WorldIslandState;
  territory: WorldTerritorySummary;
  fishing: WorldFishingSummary;
  characters: WorldCharactersSummary;
};

/**
 * Derive a read-only 3D world snapshot for one child from the scoped Dashboard.
 * Pure domain builder reused by /api/world/summary and Vitest tests.
 */
export function buildWorldSummary(
  data: Dashboard,
  requestedChildId: string | null | undefined,
  today: string,
  savedStyle?: unknown,
  options?: WorldSummaryOptions,
): WorldSummary | null {
  const children = (data.children || []).map((c) => ({
    id: c.id,
    nickname: c.nickname,
    avatar: c.avatar,
    color: c.color,
  }));
  if (!children.length) return null;

  const matchedIndex = requestedChildId ? children.findIndex((c) => c.id === requestedChildId) : -1;
  const childIndex = matchedIndex >= 0 ? matchedIndex : 0;
  const selected = children[childIndex];
  const starBalance = balance(data, selected.id);
  const dailyGoal = progress(data, selected.id, today);
  const lifetime = lifetimeEarnedStars(data, selected.id);
  const style = resolveIslandStyle(savedStyle, lifetime, childIndex);
  const displayName = islandDisplayName(style, selected.nickname);
  const catalog = islandCatalogState(lifetime);

  const tasks: WorldSummaryTask[] = visibleChildHabits(data, selected.id, today).map((h) => {
    const doneCount = countFor(data, h.id, today);
    const targetCount = Math.max(1, Number(h.target_count) || 1);
    return {
      id: h.id,
      name: h.name,
      stars: Number(h.stars) || 0,
      doneCount,
      targetCount,
      completed: doneCount >= targetCount,
      requiresApproval: Boolean(h.requires_approval),
      category: habitCategory(h),
    };
  });

  const rewards: WorldSummaryReward[] = childRewards(data.rewards || [], selected.id)
    .map((r) => {
      const gap = rewardStarGap(starBalance, r.cost) ?? Math.max(0, Number(r.cost) || 0);
      return {
        id: r.id,
        name: r.name,
        cost: Number(r.cost) || 0,
        kind: (r.kind === "device_time" ? "device_time" : "activity") as "activity" | "device_time",
        affordable: gap === 0,
        gap,
      };
    })
    .sort((a, b) => Number(b.affordable) - Number(a.affordable) || a.cost - b.cost || a.name.localeCompare(b.name));

  const altInfo = currentAltitudeInfo(starBalance);
  const names = THEME_COPY.minecraft.altitudeNames;
  const litBeacons = ALTITUDE_MILESTONES.filter((m) => starBalance >= m);
  const badgeData = computeChildBadges(data, selected.id, today);
  const territory = computeWorldTerritory(
    starBalance,
    options?.worldProgress?.peakBalance,
    options?.worldProgress?.unlockedLevel,
  );
  const fishing = buildWorldFishingSummary(
    starBalance,
    today,
    options?.fishingRows || [],
    options?.worldProgress?.autoFishingEnabled ?? true,
  );
  const characters = buildWorldCharactersSummary(starBalance, options?.characterRows || []);

  const customBadges: WorldSummaryCustomBadge[] = badgeData.visible
    ? (data.custom_badges || [])
        .filter((b) => b.child_id === selected.id)
        .slice()
        .sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0))
        .map((b) => ({
          id: b.id,
          badgeKey: b.badge_key,
          title: b.title,
          note: b.note || "",
          rank: b.rank,
          stars: Number(b.stars) || 0,
          createdAt: b.created_at,
        }))
    : [];

  return {
    familyName: data.family?.name || "我们家的成长小岛",
    today,
    viewerMode: data.ledger_read_scope?.kind || "family",
    child: selected,
    children,
    balance: starBalance,
    dailyGoal,
    tasks,
    rewards,
    altitude: {
      currentMilestone: altInfo.currentMilestone,
      currentName: altInfo.currentMilestone ? names[altInfo.currentMilestone] : null,
      nextMilestone: altInfo.nextMilestone,
      nextName: altInfo.nextMilestone ? names[altInfo.nextMilestone] : null,
      gapToNext: altInfo.gapToNext,
      litBeacons,
    },
    badges: {
      visible: badgeData.visible,
      unlockedCount: badgeData.unlockedCount,
      totalCount: badgeData.totalCount,
      items: badgeData.badges.map((b) => ({
        id: b.id,
        title: b.minecraftTitle,
        desc: b.minecraftDesc,
        unlocked: b.unlocked,
        progressText: b.progressText,
        progressPct: b.progressPct,
      })),
      customItems: customBadges,
    },
    island: {
      style,
      displayName,
      lifetime,
      catalog,
    },
    territory,
    fishing,
    characters,
  };
}
