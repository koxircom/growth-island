import type { CustomBadgeRank } from "./model";

export type CustomBadgeTemplate = {
  key:
    | "warm_guardian"
    | "gentle_manners"
    | "independent_star"
    | "brave_breakthrough"
    | "little_helper"
    | "focus_scholar"
    | "self_control"
    | "creative_spark"
    | "sport_champ"
    | "sharing_angel";
  name: string;
  desc: string;
  accent: string;
  bg: string;
};

export type CustomBadgeRankSpec = {
  rank: CustomBadgeRank;
  stars: 5 | 10 | 15;
  label: string;
  tagline: string;
  desc: string;
};

export const CUSTOM_BADGE_AWARDED_VOICE =
  "哇，恭喜你获得闪亮的专属成长徽章，星星奖励已经放进你的宝箱啦！";

export const CUSTOM_BADGE_RANKS: Record<CustomBadgeRank, CustomBadgeRankSpec> = {
  S: {
    rank: "S",
    stars: 5,
    label: "S 级",
    tagline: "小小突破",
    desc: "自动奖励 5 颗星星",
  },
  SS: {
    rank: "SS",
    stars: 10,
    label: "SS 级",
    tagline: "懂事进阶",
    desc: "自动奖励 10 颗星星",
  },
  SSS: {
    rank: "SSS",
    stars: 15,
    label: "SSS 级",
    tagline: "超级成长",
    desc: "自动奖励 15 颗星星",
  },
};

export const CUSTOM_BADGE_RANK_LIST: CustomBadgeRankSpec[] = [
  CUSTOM_BADGE_RANKS.S,
  CUSTOM_BADGE_RANKS.SS,
  CUSTOM_BADGE_RANKS.SSS,
];

export const CUSTOM_BADGE_TEMPLATES: CustomBadgeTemplate[] = [
  {
    key: "warm_guardian",
    name: "暖心守护",
    desc: "关心家人、守护弟弟妹妹",
    accent: "#e15b64",
    bg: "#fff0f2",
  },
  {
    key: "gentle_manners",
    name: "懂事有礼",
    desc: "贴心礼貌、懂得体谅他人",
    accent: "#7c58d6",
    bg: "#f4efff",
  },
  {
    key: "independent_star",
    name: "独立小达人",
    desc: "自己穿衣收拾、勇敢独立",
    accent: "#2d7d63",
    bg: "#eaf8f2",
  },
  {
    key: "brave_breakthrough",
    name: "勇敢突破",
    desc: "克服害怕、挑战新技能",
    accent: "#d97706",
    bg: "#fff7e6",
  },
  {
    key: "little_helper",
    name: "小小帮手",
    desc: "主动帮忙做家务与整理",
    accent: "#2563eb",
    bg: "#eef5ff",
  },
  {
    key: "focus_scholar",
    name: "爱学探索",
    desc: "主动阅读、专注思考解难题",
    accent: "#0d9488",
    bg: "#e9fbf8",
  },
  {
    key: "self_control",
    name: "自律之星",
    desc: "遵守约定、管好情绪与时间",
    accent: "#4f46e5",
    bg: "#eef0ff",
  },
  {
    key: "creative_spark",
    name: "创意发明",
    desc: "动手搭造与奇思妙想",
    accent: "#c026d3",
    bg: "#fdf0ff",
  },
  {
    key: "sport_champ",
    name: "活力健将",
    desc: "解锁运动新本领",
    accent: "#ea580c",
    bg: "#fff2ea",
  },
  {
    key: "sharing_angel",
    name: "分享天使",
    desc: "大方分享与友善合作",
    accent: "#db2777",
    bg: "#fff0f7",
  },
];

export function starsForCustomBadgeRank(rank: CustomBadgeRank): 5 | 10 | 15 {
  return CUSTOM_BADGE_RANKS[rank].stars;
}

export function findCustomBadgeTemplate(key: string): CustomBadgeTemplate {
  return CUSTOM_BADGE_TEMPLATES.find((t) => t.key === key) || CUSTOM_BADGE_TEMPLATES[0];
}
