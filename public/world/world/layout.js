import { boot } from "./island-data.js";

const currentBalance = Math.max(0, Math.floor(Number(boot.summary?.balance ?? 0)));
const peakBalance = Math.max(
  currentBalance,
  Math.floor(Number(boot.summary?.territory?.peakBalance ?? currentBalance)),
);
const lifetimeStars = Math.max(0, Math.floor(Number(boot.summary?.island?.lifetime ?? 0)));

const TERRITORY_ZONES = [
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
    teleport: [-31, 2],
  },
  {
    level: 3,
    id: "pool",
    need: 100,
    name: "海景泳池露台",
    desc: "84㎡波光泳池与96㎡海景休闲木露台",
    areaSqm: 180,
    teleport: [-12, 22.5],
  },
  {
    level: 4,
    id: "court",
    need: 150,
    name: "活力球场与炫酷车库",
    desc: "156㎡东翼半场篮球场与48㎡车棚酷车",
    areaSqm: 204,
    teleport: [24, 2.5],
  },
  {
    level: 5,
    id: "mountain",
    need: 220,
    name: "苍翠后山与云端栈道",
    desc: "可攀登石阶后山、山涧瀑布与15㎡玻璃观景栈道",
    areaSqm: 680,
    teleport: [5, -27.5],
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
    teleport: [27, 22],
  },
  {
    level: 7,
    id: "dragon",
    need: 400,
    name: "末影龙圣殿",
    desc: "196㎡黑曜石祭坛、四座紫晶柱与盘旋守卫末影龙",
    areaSqm: 196,
    teleport: [38, -28],
    showcase: [
      [56, 28, -46],
      [41, 14, -31],
    ],
  },
];

function resolveLevel(bal) {
  const serverLevel = Number(boot.summary?.territory?.level);
  if (Number.isInteger(serverLevel) && serverLevel >= 1 && serverLevel <= 7) {
    return serverLevel;
  }
  let lvl = 1;
  for (const z of TERRITORY_ZONES) {
    if (bal >= z.need) lvl = z.level;
  }
  return lvl;
}

const TERRITORY_LEVEL = resolveLevel(peakBalance);

const BOUNDS_BY_LEVEL = {
  1: { x0: -26, x1: 27, z0: -28, z1: 24 },
  2: { x0: -32, x1: 27, z0: -28, z1: 24 },
  3: { x0: -32, x1: 27, z0: -28, z1: 36 },
  4: { x0: -32, x1: 39, z0: -28, z1: 36 },
  5: { x0: -32, x1: 39, z0: -33, z1: 36 },
  6: { x0: -34, x1: 42, z0: -34, z1: 38 },
  7: { x0: -34, x1: 54, z0: -46, z1: 38 },
};

const ISLAND = BOUNDS_BY_LEVEL[TERRITORY_LEVEL] || BOUNDS_BY_LEVEL[1];

function unlockedRects() {
  const rects = [ISLAND];
  if (TERRITORY_LEVEL >= 2) {
    rects.push({ x0: -44, x1: -26, z0: -5, z1: 9 });
  }
  if (TERRITORY_LEVEL >= 5) {
    rects.push({ x0: -26, x1: 38, z0: -91, z1: -27 });
  }
  return rects;
}

function isInUnlockedBounds(x, z) {
  return unlockedRects().some((r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1);
}

function clampToUnlockedBounds(x, z) {
  if (isInUnlockedBounds(x, z)) return { x, z, clamped: false };
  let best = { x, z };
  let bestDist = Infinity;
  for (const r of unlockedRects()) {
    const cx = Math.max(r.x0 + 0.3, Math.min(r.x1 - 0.3, x));
    const cz = Math.max(r.z0 + 0.3, Math.min(r.z1 - 0.3, z));
    const dist = Math.hypot(cx - x, cz - z);
    if (dist < bestDist) {
      bestDist = dist;
      best = { x: cx, z: cz };
    }
  }
  return { x: best.x, z: best.z, clamped: true };
}

const HOUSE = { x0: -4, x1: 5, z0: -24, z1: -16, height: 5 };
const SPAWN = { x: 0.5, z: 11.5, heading: Math.PI };

const POOL =
  TERRITORY_LEVEL >= 3
    ? { x0: -19, x1: -5, z0: 25, z1: 31, water: -0.22, bed: -3 }
    : null;
const POOL_LADDER = POOL ? { x0: -6.65, x1: -5.9, z: POOL.z0 + 0.3 } : null;
const POOL_LAMPS = POOL ? { xs: [-16, -12, -8], y: -1.21 } : null;

const COURT = TERRITORY_LEVEL >= 4 ? { x0: 21, x1: 33, z0: -4, z1: 9 } : null;
const RIM = COURT ? { x: 20.72, y: 3.05, z: 2.5, r: 0.31 } : null;

const SHELTER =
  TERRITORY_LEVEL >= 5
    ? { x0: -64, z0: -98, w: 136, d: 146 }
    : {
        x0: ISLAND.x0 - 18,
        z0: ISLAND.z0 - 10,
        w: ISLAND.x1 - ISLAND.x0 + 30,
        d: ISLAND.z1 - ISLAND.z0 + 20,
      };

const LIGHT_VOLUME = {
  min: [-24, -1, -28],
  extent: [72, 12, 72],
  size: [72, 16, 72],
};

const INTRO =
  TERRITORY_LEVEL >= 5
    ? { pos: [58, 46, 74], portrait: [92, 72, 114], look: [4, 2, -6] }
    : TERRITORY_LEVEL >= 3
      ? { pos: [48, 36, 62], portrait: [76, 56, 94], look: [2, 0, 4] }
      : { pos: [38, 30, 50], portrait: [60, 46, 76], look: [0, 0, 0] };

const TERRAIN = boot.style.terrain;
const HOUSE_STYLE = boot.style.house;
const HOUSE_COLOR = boot.style.color;
const DECOR = boot.style.decor || [];
const ISLAND_DISPLAY_NAME =
  boot.summary?.island?.displayName || boot.style.name || "方块成长世界";

const FISHING_POS = TERRITORY_LEVEL >= 2 ? { x: -33.5, z: 2.0 } : { x: -23.5, z: 2.0 };
const MOBS_POS = { x: 11.5, z: 10.0 };
const TERRITORY_TABLE_POS = { x: -13.5, z: -9.5 };
const TOWER_BASE = TERRITORY_TABLE_POS;
const BADGE_WALL_POS = { x: 13.5, z: -9.5 };
const HOME_GATE_POS = { x: 0.5, z: 19 };
const STUDIO_POS = { x: 7.5, z: 9.5 };
const GARDEN_POS = { x: -20, z: 6 };
const FOUNTAIN_POS = { x: 0.5, z: -8.5 };
const DRAGON_SANCTUARY = TERRITORY_LEVEL >= 7 ? { x: 41, z: -31, size: 14 } : null;

// Distinct icons per station — no player-face icons on Tower/Garden!
const STATIONS = [
  { id: "tasks", name: "营地", en: "Tasks", icon: "scroll", at: [-9.5, 4.5], look: [-11, 2.5] },
  { id: "jar", name: "宝箱", en: "Chest", icon: "honors", at: [0.5, 3.8], look: [0.5, 1.5] },
  { id: "rewards", name: "交易所", en: "Rewards", icon: "seal", at: [10.5, 4.5], look: [12, 2.5] },
  { id: "tower", name: "版图", en: "Territory", icon: "map", at: [-11.5, -7.5], look: [-13.5, -9.5] },
  {
    id: "fishing",
    name: "钓鱼台",
    en: "Fishing",
    icon: "pool",
    at: [FISHING_POS.x + 1.8, FISHING_POS.z],
    look: [FISHING_POS.x, FISHING_POS.z],
  },
  {
    id: "mobs",
    name: "角色店",
    en: "Mobs",
    icon: "eye",
    at: [MOBS_POS.x - 1.5, MOBS_POS.z],
    look: [MOBS_POS.x, MOBS_POS.z],
  },
  { id: "badges", name: "徽章墙", en: "Badges", icon: "medal", at: [11.5, -7.5], look: [13.5, -9.5] },
  { id: "garden", name: "花园", en: "Garden", icon: "heart", at: [-17.5, 6], look: [-20, 6] },
  { id: "studio", name: "装扮工坊", en: "Studio", icon: "works", at: [5.5, 9.5], look: [7.5, 9.5] },
  { id: "home", name: "回小岛", en: "Home", icon: "portal", at: [0.5, 16.5], look: [0.5, 19] },
];

const BASE_TREES = [
  [-21, -20],
  [18, -22],
  [-21, -4],
  [-20, 15],
  [18, 16],
  [-13, -23],
];
const STAGE_TREES = {
  3: [
    [-24, 24],
    [-1, 29],
  ],
  4: [
    [35, -3],
    [34, -20],
    [34, 15],
  ],
  5: [
    [-10, -29],
    [16, -29],
  ],
  6: [
    [-29, -22],
    [-28, 29],
    [37, 29],
    [20, 31],
  ],
};
const TREES = [
  ...BASE_TREES,
  ...(TERRITORY_LEVEL >= 3 ? STAGE_TREES[3] : []),
  ...(TERRITORY_LEVEL >= 4 ? STAGE_TREES[4] : []),
  ...(TERRITORY_LEVEL >= 5 ? STAGE_TREES[5] : []),
  ...(TERRITORY_LEVEL >= 6 ? STAGE_TREES[6] : []),
];

const CAT_ANCHORS = [
  [0.5, -19.5],
  [1.5, -12.5],
  [-4.5, 6.5],
  [4.5, 6.5],
  [0.5, 8.5],
];
const DOG_ANCHORS = [
  [0.5, 13.5],
  [5.5, 11.5],
  [-6.5, 7.5],
  [8.5, -1.5],
  [-9.5, -2.5],
];
const PETS = {
  ...(boot.style.pet === "cat" || boot.style.pet === "both" ? { cat: { anchors: CAT_ANCHORS } } : {}),
  ...(boot.style.pet === "dog" || boot.style.pet === "both" ? { dog: { anchors: DOG_ANCHORS } } : {}),
};

export {
  BADGE_WALL_POS,
  COURT,
  DECOR,
  DRAGON_SANCTUARY,
  FISHING_POS,
  FOUNTAIN_POS,
  GARDEN_POS,
  HOME_GATE_POS,
  HOUSE,
  HOUSE_COLOR,
  HOUSE_STYLE,
  INTRO,
  ISLAND,
  ISLAND_DISPLAY_NAME,
  LIGHT_VOLUME,
  MOBS_POS,
  PETS,
  POOL,
  POOL_LADDER,
  POOL_LAMPS,
  RIM,
  SHELTER,
  SPAWN,
  STATIONS,
  STUDIO_POS,
  TERRAIN,
  TERRITORY_LEVEL,
  TERRITORY_TABLE_POS,
  TERRITORY_ZONES,
  TOWER_BASE,
  TREES,
  clampToUnlockedBounds,
  currentBalance as CURRENT_BALANCE,
  isInUnlockedBounds,
  lifetimeStars as LIFETIME_STARS,
  peakBalance as PEAK_BALANCE,
};
