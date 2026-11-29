export type TerritoryStageLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type TerritoryZoneId = "camp" | "pier" | "pool" | "court" | "mountain" | "estate" | "dragon";

export type TerritoryStageDef = {
  level: TerritoryStageLevel;
  id: TerritoryZoneId;
  need: number;
  name: string;
  desc: string;
  areaSqm: number;
  teleport: readonly [number, number];
  showcase?: readonly [readonly [number, number, number], readonly [number, number, number]];
};

export type TerritoryZoneStatus = TerritoryStageDef & {
  unlocked: boolean;
  gap: number;
};

export type WorldTerritorySummary = {
  level: TerritoryStageLevel;
  maxLevel: 7;
  currentId: TerritoryZoneId;
  currentName: string;
  areaSqm: number;
  currentBalance: number;
  peakBalance: number;
  nextThreshold: number | null;
  nextName: string | null;
  gapToNext: number;
  unlockedIds: TerritoryZoneId[];
  zones: TerritoryZoneStatus[];
};

/**
 * 7 permanent territory stages unlocked once by in-hand star balance.
 * Each stage reports its real facility footprint in square meters (1 block = 1m).
 */
export const TERRITORY_STAGES: readonly TerritoryStageDef[] = [
  {
    level: 1,
    id: "camp",
    need: 0,
    name: "初始小岛营地",
    desc: "温暖小屋（72㎡）、任务营地与绿植中央庭院",
    areaSqm: 432,
    teleport: [0.5, 11.5],
  },
  {
    level: 2,
    id: "pier",
    need: 60,
    name: "西岸海风码头",
    desc: "木质伸海栈桥（49㎡）、星海钓鱼台与摇曳帆船",
    areaSqm: 70,
    teleport: [-31.0, 2.0],
  },
  {
    level: 3,
    id: "pool",
    need: 100,
    name: "海景泳池露台",
    desc: "84㎡波光泳池与96㎡海景休闲木露台",
    areaSqm: 180,
    teleport: [-12.0, 22.5],
  },
  {
    level: 4,
    id: "court",
    need: 150,
    name: "活力球场与炫酷车库",
    desc: "156㎡东翼半场篮球场与48㎡车棚酷车",
    areaSqm: 204,
    teleport: [24.0, 2.5],
  },
  {
    level: 5,
    id: "mountain",
    need: 220,
    name: "苍翠后山与云端栈道",
    desc: "可攀登石阶后山、山涧瀑布与15㎡玻璃观景栈道",
    areaSqm: 680,
    teleport: [5.0, -27.5],
    showcase: [
      [5, 42, 6],
      [5, 14, -56],
    ],
  },
  {
    level: 6,
    id: "estate",
    need: 300,
    name: "终极海岛大庄园",
    desc: "38㎡东南海角观景亭、环岛林地与庆典金旗",
    areaSqm: 320,
    teleport: [27.0, 22.0],
  },
  {
    level: 7,
    id: "dragon",
    need: 400,
    name: "末影龙圣殿",
    desc: "196㎡黑曜石祭坛、四座紫晶柱与盘旋守卫末影龙",
    areaSqm: 196,
    teleport: [38.0, -28.0],
    showcase: [
      [56, 28, -46],
      [41, 14, -31],
    ],
  },
] as const;

export function territoryLevelForStars(stars: number): TerritoryStageLevel {
  const safe = Number.isFinite(stars) ? Math.max(0, Math.floor(stars)) : 0;
  let lvl: TerritoryStageLevel = 1;
  for (const stage of TERRITORY_STAGES) {
    if (safe >= stage.need) lvl = stage.level;
  }
  return lvl;
}

/**
 * Compute progressive expanding territory state from in-hand star balance + persisted peak progress.
 * Once an in-hand threshold is reached, the unlocked territory level never shrinks when stars are spent.
 */
export function computeWorldTerritory(
  currentBalance: number,
  peakBalance?: number,
  persistedLevel?: number,
): WorldTerritorySummary {
  const safeBalance = Number.isFinite(currentBalance) ? Math.max(0, Math.floor(currentBalance)) : 0;
  const safePeak = Number.isFinite(peakBalance)
    ? Math.max(safeBalance, Math.floor(peakBalance!))
    : safeBalance;
  const rawPersisted =
    typeof persistedLevel === "number" && Number.isInteger(persistedLevel)
      ? Math.min(7, Math.max(1, persistedLevel))
      : 1;
  const effectiveLevel = Math.max(rawPersisted, territoryLevelForStars(safePeak)) as TerritoryStageLevel;

  let current: TerritoryStageDef = TERRITORY_STAGES[0];
  let next: TerritoryStageDef | null = null;
  let totalAreaSqm = 0;

  const zones: TerritoryZoneStatus[] = TERRITORY_STAGES.map((stage) => {
    const unlocked = effectiveLevel >= stage.level;
    if (unlocked) {
      current = stage;
      totalAreaSqm += stage.areaSqm;
    } else if (next === null) {
      next = stage;
    }
    return {
      ...stage,
      unlocked,
      gap: unlocked ? 0 : Math.max(0, stage.need - safeBalance),
    };
  });

  const nextStage = next as TerritoryStageDef | null;

  return {
    level: current.level,
    maxLevel: 7,
    currentId: current.id,
    currentName: current.name,
    areaSqm: totalAreaSqm,
    currentBalance: safeBalance,
    peakBalance: safePeak,
    nextThreshold: nextStage ? nextStage.need : null,
    nextName: nextStage ? nextStage.name : null,
    gapToNext: nextStage ? Math.max(0, nextStage.need - safeBalance) : 0,
    unlockedIds: zones.filter((z) => z.unlocked).map((z) => z.id),
    zones,
  };
}
