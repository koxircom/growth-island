export type ThemeId = "island" | "minecraft";

export const THEME_STORAGE_KEY = "growth-island-theme-v1";
export const THEME_CHANGE_EVENT = "growth-island-theme-changed";

export type AltitudeNames = {
  20: string;
  40: string;
  60: string;
  80: string;
  100: string;
};

export type ThemeCopy = {
  id: ThemeId;
  switchToLabel: string;
  switchToShort: string;
  brandName: string;
  brandSub: string;
  navGroupLabel: string;
  homeNav: string;
  timerNav: string;
  growthNav: string;
  rewardsNav: string;
  penaltiesNav: string;
  parentNav: string;
  mobileHomeNav: string;
  mobileTimerNav: string;
  mobileGrowthNav: string;
  mobileRewardsNav: string;
  mobilePenaltiesNav: string;
  mobileParentNav: string;
  rewardHeading: string;
  rewardsLinkLabel: string;
  childrenSectionLabel: string;
  kindNote: readonly [string, string];
  heroPill: string;
  heroTitle: readonly [string, string];
  heroBody: readonly [string, string];
  heroFoot: string;
  homePickTitle: string;
  homePickSub: string;
  childBadgeLabel: string;
  childCardSub: string;
  childSlogan: string;
  childEnterLabel: string;
  gardenTitle: string;
  gardenSub: string;
  gardenFootnote: string;
  vaultTitle: string;
  starJarTitle: string;
  starJarEmpty: string;
  wishTitle: string;
  earnedChartTitle: (days: number) => string;
  balanceChartTitle: (days: number) => string;
  badgeWallTitle: string;
  badgeWallSub: string;
  footerBrand: string;
  footerMotto: string;
  altitudeNames: AltitudeNames;
};

export const THEME_COPY: Record<ThemeId, ThemeCopy> = {
  island: {
    id: "island",
    switchToLabel: "《我的世界》",
    switchToShort: "方块",
    brandName: "成长小岛",
    brandSub: "GROW A LITTLE, EVERY DAY",
    navGroupLabel: "我们的成长旅程",
    homeNav: "家庭首页",
    timerNav: "专注与游戏",
    growthNav: "双人成长",
    rewardsNav: "奖励小屋",
    penaltiesNav: "惩罚",
    parentNav: "家长空间",
    mobileHomeNav: "首页",
    mobileTimerNav: "计时",
    mobileGrowthNav: "成长",
    mobileRewardsNav: "奖励",
    mobilePenaltiesNav: "惩罚",
    mobileParentNav: "家长",
    rewardHeading: "奖励小屋",
    rewardsLinkLabel: "去奖励小屋",
    childrenSectionLabel: "小岛居民",
    kindNote: ["不和别人比，", "只看自己的小进步。"],
    heroPill: "✦ 今日探险已开启",
    heroTitle: ["小小的坚持，", "会长成大大的力量。"],
    heroBody: ["选择自己的小岛，开始今天的小任务。", "每一次主动尝试，都值得被看见。"],
    heroFoot: "成长没有比赛，每个人都有自己的光。",
    homePickTitle: "今天，去谁的小岛？",
    homePickSub: "两个独立的空间，两段各自精彩的旅程",
    childBadgeLabel: "探索者",
    childCardSub: "我的成长小岛",
    childSlogan: "今天也有小小的进步",
    childEnterLabel: "进入我的小岛",
    gardenTitle: "今日成长花园",
    gardenSub: "慢慢来就好",
    gardenFootnote: "每日小花 · 随今天已确认的记录变化 · 不消耗星星",
    vaultTitle: "存星小金库",
    starJarTitle: "我的星星罐",
    starJarEmpty: "星星罐准备好了，快去打卡攒第一颗星吧！",
    wishTitle: "下一个小愿望",
    earnedChartTitle: (days) => `近 ${days} 天每日获得星星`,
    balanceChartTitle: (days) => `近 ${days} 天星星余额累计走势`,
    badgeWallTitle: "小岛成长徽章",
    badgeWallSub: "只记录自己的每一步突破，花掉星星也不会消失",
    footerBrand: "成长小岛",
    footerMotto: "让成长回到每一个温暖的日常",
    altitudeNames: {
      20: "小营地",
      40: "树屋",
      60: "灯塔",
      80: "热气球",
      100: "星空城堡",
    },
  },
  minecraft: {
    id: "minecraft",
    switchToLabel: "小岛原版",
    switchToShort: "原版",
    brandName: "方块小岛",
    brandSub: "CRAFT A LITTLE, EVERY DAY",
    navGroupLabel: "方块冒险菜单",
    homeNav: "方块大本营",
    timerNav: "红石计时",
    growthNav: "双人冒险",
    rewardsNav: "村庄交易所",
    penaltiesNav: "守护约定",
    parentNav: "管理员台",
    mobileHomeNav: "大本营",
    mobileTimerNav: "红石",
    mobileGrowthNav: "冒险",
    mobileRewardsNav: "交易所",
    mobilePenaltiesNav: "守护",
    mobileParentNav: "管理",
    rewardHeading: "村庄交易所",
    rewardsLinkLabel: "去村庄交易所",
    childrenSectionLabel: "冒险小队",
    kindNote: ["不抢别人矿脉，", "每天挖出自己的小宝石。"],
    heroPill: "⛏ 今日方块冒险已开启",
    heroTitle: ["一块一砖垒起来，", "就会建成大城堡。"],
    heroBody: ["选一位小冒险家，领今天的方块小任务。", "每一次认真完成，都会点亮经验光球。"],
    heroFoot: "成长不是竞赛，每人都有自己的明亮主世界。",
    homePickTitle: "今天，进入谁的方块基地？",
    homePickSub: "两座独立主世界，各自建造精彩冒险",
    childBadgeLabel: "建造者",
    childCardSub: "我的方块基地",
    childSlogan: "今天也在稳稳升级中",
    childEnterLabel: "进入方块基地",
    gardenTitle: "今日方块苗圃",
    gardenSub: "种好今日小树苗",
    gardenFootnote: "方块小花与树苗 · 随今天已确认的记录绽放 · 不消耗星星",
    vaultTitle: "黄金星星金库",
    starJarTitle: "我的星星宝箱",
    starJarEmpty: "宝箱还空着，完成一个小任务装进第一颗星吧！",
    wishTitle: "下一个合成愿望",
    earnedChartTitle: (days) => `近 ${days} 天每日方块收获`,
    balanceChartTitle: (days) => `近 ${days} 天小岛探险海拔`,
    badgeWallTitle: "方块成就进度墙",
    badgeWallSub: "点亮的方块成就会永久保存，兑换奖励也不会消失",
    footerBrand: "方块小岛 · 我的世界",
    footerMotto: "一块一砖，认真筑造温暖日常",
    altitudeNames: {
      20: "橡木营地",
      40: "铁矿基地",
      60: "红石高塔",
      80: "钻石神殿",
      100: "末地星空城",
    },
  },
};

export function normalizeThemeId(value: unknown): ThemeId {
  return value === "minecraft" ? "minecraft" : "island";
}

export function readStoredTheme(): ThemeId {
  try {
    const raw = globalThis.localStorage?.getItem(THEME_STORAGE_KEY);
    return normalizeThemeId(raw);
  } catch {
    return "island";
  }
}

export function writeStoredTheme(theme: ThemeId): void {
  const normalized = normalizeThemeId(theme);
  try {
    globalThis.localStorage?.setItem(THEME_STORAGE_KEY, normalized);
  } catch {
    // Ignore storage errors in private browsing or restricted sandboxes.
  }
  try {
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT, { detail: normalized }));
    }
  } catch {
    // Ignore event dispatch issues in non-browser tests.
  }
}
