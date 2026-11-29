import { offsetDay } from "./model";

export type FishRarity = "common" | "uncommon" | "rare" | "epic" | "legendary";
export type FishingCastSource = "manual" | "idle_auto" | "offline_auto";

export type FishingRodSpec = {
  id: "rod_bamboo" | "rod_bronze" | "rod_emerald" | "rod_amethyst" | "rod_dragon";
  tier: 1 | 2 | 3 | 4 | 5;
  minBalance: number;
  name: string;
  maxStars: number;
  poleColor: string;
  accentColor: string;
  desc: string;
};

export const FISHING_RODS: readonly FishingRodSpec[] = [
  {
    id: "rod_bamboo",
    tier: 1,
    minBalance: 0,
    name: "竹木新手竿",
    maxStars: 2,
    poleColor: "#c89b54",
    accentColor: "#65a30d",
    desc: "可钓普通鱼、闪亮鱼与稀有月光锦鲤（最高 +2★）",
  },
  {
    id: "rod_bronze",
    tier: 2,
    minBalance: 40,
    name: "青铜海风竿",
    maxStars: 3,
    poleColor: "#b45309",
    accentColor: "#38bdf8",
    desc: "解锁史诗大鱼：黄金皇冠鲷、蓝宝石剑鱼（最高 +3★）",
  },
  {
    id: "rod_emerald",
    tier: 3,
    minBalance: 60,
    name: "翡翠秘银竿",
    maxStars: 4,
    poleColor: "#059669",
    accentColor: "#facc15",
    desc: "解锁传说巨鱼：星辉幼鲸（最高 +4★）",
  },
  {
    id: "rod_amethyst",
    tier: 4,
    minBalance: 80,
    name: "紫晶星辉竿",
    maxStars: 5,
    poleColor: "#7c3aed",
    accentColor: "#f472b6",
    desc: "解锁神话龙鱼：深海星辰龙鱼（最高 +5★）",
  },
  {
    id: "rod_dragon",
    tier: 5,
    minBalance: 200,
    name: "龙息星海神竿",
    maxStars: 5,
    poleColor: "#312e81",
    accentColor: "#fbbf24",
    desc: "全鱼种终极爆率（85% 中星 · 神话率 4 倍 · +25% 巨鱼体型）",
  },
] as const;

export function fishingRodForBalance(balance: number): FishingRodSpec {
  const safe = Number.isFinite(balance) ? Math.max(0, Math.floor(balance)) : 0;
  let current = FISHING_RODS[0];
  for (const rod of FISHING_RODS) {
    if (safe >= rod.minBalance) current = rod;
  }
  return current;
}

export type FishCatalogEntry = {
  id: string;
  name: string;
  rarity: FishRarity;
  rarityLabel: string;
  stars: number;
  minRodTier: 1 | 2 | 3 | 4;
  minCm: number;
  maxCm: number;
  minGrams: number;
  maxGrams: number;
  badgeColor: string;
};

export const FISHING_CATALOG: readonly FishCatalogEntry[] = [
  { id: "sardine", name: "海风小沙丁", rarity: "common", rarityLabel: "普通", stars: 0, minRodTier: 1, minCm: 14, maxCm: 26, minGrams: 80, maxGrams: 220, badgeColor: "#64748b" },
  { id: "clownfish", name: "珊瑚小丑鱼", rarity: "common", rarityLabel: "普通", stars: 0, minRodTier: 1, minCm: 12, maxCm: 22, minGrams: 90, maxGrams: 240, badgeColor: "#64748b" },
  { id: "puffer", name: "彩虹泡泡鱼", rarity: "common", rarityLabel: "普通", stars: 0, minRodTier: 1, minCm: 18, maxCm: 34, minGrams: 220, maxGrams: 580, badgeColor: "#64748b" },
  { id: "star_shell", name: "星纹海螺", rarity: "common", rarityLabel: "普通", stars: 0, minRodTier: 1, minCm: 10, maxCm: 20, minGrams: 110, maxGrams: 320, badgeColor: "#64748b" },
  { id: "silver_crucian", name: "银星鲫鱼", rarity: "uncommon", rarityLabel: "闪亮", stars: 1, minRodTier: 1, minCm: 26, maxCm: 44, minGrams: 450, maxGrams: 1150, badgeColor: "#2e7d32" },
  { id: "amber_lantern", name: "琥珀灯笼鱼", rarity: "uncommon", rarityLabel: "闪亮", stars: 1, minRodTier: 1, minCm: 28, maxCm: 48, minGrams: 520, maxGrams: 1350, badgeColor: "#2e7d32" },
  { id: "moon_koi", name: "月光锦鲤", rarity: "rare", rarityLabel: "稀有", stars: 2, minRodTier: 1, minCm: 45, maxCm: 76, minGrams: 1600, maxGrams: 3800, badgeColor: "#1d4ed8" },
  { id: "jade_grouper", name: "翡翠石斑鱼", rarity: "rare", rarityLabel: "稀有", stars: 2, minRodTier: 1, minCm: 52, maxCm: 88, minGrams: 2200, maxGrams: 5200, badgeColor: "#1d4ed8" },
  { id: "gold_bream", name: "黄金皇冠鲷", rarity: "epic", rarityLabel: "史诗大鱼", stars: 3, minRodTier: 2, minCm: 78, maxCm: 128, minGrams: 4800, maxGrams: 10800, badgeColor: "#7c3aed" },
  { id: "sapphire_marlin", name: "蓝宝石剑鱼", rarity: "epic", rarityLabel: "史诗大鱼", stars: 3, minRodTier: 2, minCm: 105, maxCm: 168, minGrams: 8500, maxGrams: 18500, badgeColor: "#7c3aed" },
  { id: "star_whale", name: "星辉幼鲸", rarity: "legendary", rarityLabel: "传说巨鱼", stars: 4, minRodTier: 3, minCm: 165, maxCm: 255, minGrams: 24000, maxGrams: 48000, badgeColor: "#b45309" },
  { id: "dragon_arowana", name: "深海星辰龙鱼", rarity: "legendary", rarityLabel: "神话龙鱼", stars: 5, minRodTier: 4, minCm: 220, maxCm: 330, minGrams: 36000, maxGrams: 72000, badgeColor: "#b91c1c" },
] as const;

export type FishingOdds = {
  starChancePct: number;
  bigFishChancePct: number;
  maxPossibleStars: number;
  sizeBoostPct: number;
  expectedStars: number;
  nextBoostAt: number | null;
  weights: {
    stars0: number;
    stars1: number;
    stars2: number;
    stars3: number;
    stars4: number;
    stars5: number;
  };
};

const FISHING_ODDS_BANDS = [
  { min: 200, weights: { stars0: 15, stars1: 18, stars2: 25, stars3: 22, stars4: 12, stars5: 8 } },
  { min: 120, weights: { stars0: 22, stars1: 22, stars2: 26, stars3: 18, stars4: 8, stars5: 4 } },
  { min: 80, weights: { stars0: 30, stars1: 26, stars2: 24, stars3: 13, stars4: 5, stars5: 2 } },
  { min: 60, weights: { stars0: 40, stars1: 30, stars2: 20, stars3: 8, stars4: 2, stars5: 0 } },
  { min: 40, weights: { stars0: 52, stars1: 30, stars2: 14, stars3: 4, stars4: 0, stars5: 0 } },
  { min: 20, weights: { stars0: 65, stars1: 28, stars2: 7, stars3: 0, stars4: 0, stars5: 0 } },
  { min: 0, weights: { stars0: 82, stars1: 16, stars2: 2, stars3: 0, stars4: 0, stars5: 0 } },
] as const;

export function fishingOddsForBalance(balance: number): FishingOdds {
  const safe = Number.isFinite(balance) ? Math.max(0, Math.floor(balance)) : 0;
  const band = FISHING_ODDS_BANDS.find((b) => safe >= b.min) ?? FISHING_ODDS_BANDS[FISHING_ODDS_BANDS.length - 1];
  const w = band.weights;
  const starChancePct = 100 - w.stars0;
  const bigFishChancePct = w.stars2 + w.stars3 + w.stars4 + w.stars5;
  const maxPossibleStars = w.stars5 > 0 ? 5 : w.stars4 > 0 ? 4 : w.stars3 > 0 ? 3 : 2;
  const sizeBoostPct = Math.min(25, Math.floor(safe / 10));
  const expectedStars =
    Math.round(((w.stars1 * 1 + w.stars2 * 2 + w.stars3 * 3 + w.stars4 * 4 + w.stars5 * 5) / 100) * 100) / 100;

  let nextBoostAt: number | null = null;
  for (let i = FISHING_ODDS_BANDS.length - 1; i >= 0; i--) {
    if (safe < FISHING_ODDS_BANDS[i].min) {
      nextBoostAt = FISHING_ODDS_BANDS[i].min;
      break;
    }
  }

  return {
    starChancePct,
    bigFishChancePct,
    maxPossibleStars,
    sizeBoostPct,
    expectedStars,
    nextBoostAt,
    weights: { ...w },
  };
}

export type FishingCatchRow = {
  id: string;
  day: string;
  is_rewarded: boolean;
  source?: FishingCastSource;
  fish_id: string;
  fish_name: string;
  rarity: FishRarity;
  size_cm: number;
  weight_g: number;
  stars_awarded: number;
  created_at: string;
};

export type FishingSpeciesProgress = FishCatalogEntry & {
  caughtCount: number;
  bestCm: number | null;
  bestGrams: number | null;
  requiredRodName: string;
  requiredBalance: number;
  rodUnlocked: boolean;
};

export type WorldFishingSummary = {
  autoFishingEnabled: boolean;
  canRewardToday: boolean;
  odds: FishingOdds;
  currentRod: FishingRodSpec;
  nextRod: FishingRodSpec | null;
  rods: (FishingRodSpec & { unlocked: boolean; equipped: boolean; gap: number })[];
  caughtSpeciesCount: number;
  totalSpeciesCount: number;
  totalStarEarned: number;
  biggestCatch: FishingCatchRow | null;
  recentOfflineCatch: FishingCatchRow | null;
  recentCatches: FishingCatchRow[];
  speciesProgress: FishingSpeciesProgress[];
};

export function buildWorldFishingSummary(
  balance: number,
  today: string,
  rows: readonly FishingCatchRow[] = [],
  autoFishingEnabled = true,
): WorldFishingSummary {
  const safe = Number.isFinite(balance) ? Math.max(0, Math.floor(balance)) : 0;
  const odds = fishingOddsForBalance(safe);
  const currentRod = fishingRodForBalance(safe);
  const nextRod = FISHING_RODS.find((r) => r.tier > currentRod.tier) ?? null;
  const rods = FISHING_RODS.map((r) => ({
    ...r,
    unlocked: safe >= r.minBalance,
    equipped: r.id === currentRod.id,
    gap: Math.max(0, r.minBalance - safe),
  }));

  const canRewardToday = !rows.some((r) => r.is_rewarded && String(r.day).slice(0, 10) === today);

  const bySpecies = new Map<string, { count: number; bestCm: number; bestGrams: number }>();
  let totalStarEarned = 0;
  let biggestCatch: FishingCatchRow | null = null;

  for (const row of rows) {
    if (row.is_rewarded && row.stars_awarded > 0) totalStarEarned += Number(row.stars_awarded) || 0;
    if (!biggestCatch || Number(row.size_cm) > Number(biggestCatch.size_cm)) {
      biggestCatch = row;
    }
    const prev = bySpecies.get(row.fish_id);
    if (!prev) {
      bySpecies.set(row.fish_id, { count: 1, bestCm: Number(row.size_cm) || 0, bestGrams: Number(row.weight_g) || 0 });
    } else {
      prev.count += 1;
      prev.bestCm = Math.max(prev.bestCm, Number(row.size_cm) || 0);
      prev.bestGrams = Math.max(prev.bestGrams, Number(row.weight_g) || 0);
    }
  }

  const speciesProgress: FishingSpeciesProgress[] = FISHING_CATALOG.map((spec) => {
    const stat = bySpecies.get(spec.id);
    const reqRod = FISHING_RODS.find((r) => r.tier === spec.minRodTier) ?? FISHING_RODS[0];
    return {
      ...spec,
      caughtCount: stat?.count ?? 0,
      bestCm: stat ? stat.bestCm : null,
      bestGrams: stat ? stat.bestGrams : null,
      requiredRodName: reqRod.name,
      requiredBalance: reqRod.minBalance,
      rodUnlocked: currentRod.tier >= spec.minRodTier,
    };
  });

  const sortedRecent = [...rows]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, 10);

  const minOfflineDay = offsetDay(today, -3);
  const recentOfflineCatch =
    sortedRecent.find(
      (r) => r.source === "offline_auto" && String(r.day).slice(0, 10) >= minOfflineDay,
    ) ?? null;

  return {
    autoFishingEnabled: autoFishingEnabled !== false,
    canRewardToday,
    odds,
    currentRod,
    nextRod,
    rods,
    caughtSpeciesCount: speciesProgress.filter((s) => s.caughtCount > 0).length,
    totalSpeciesCount: FISHING_CATALOG.length,
    totalStarEarned,
    biggestCatch,
    recentOfflineCatch,
    recentCatches: sortedRecent,
    speciesProgress,
  };
}
