export type WorldCharacterTier = "萌宠" | "动物" | "经典" | "传说";
export type WorldCharacterMovement = "land" | "fly" | "swim" | "dragon";

export type WorldCharacterDef = {
  id: string;
  name: string;
  cost: number;
  tier: WorldCharacterTier;
  movement: WorldCharacterMovement;
  zoneHint: string;
  desc: string;
};

/**
 * All 15 purchasable 3D characters backed by MIT PrismarineJS entity geometry models.
 * Costs are intentionally gentle (2 to 10 stars max) so children can redeem frequently.
 */
export const WORLD_CHARACTER_CATALOG: readonly WorldCharacterDef[] = [
  { id: "pig", name: "粉红小猪", cost: 2, tier: "萌宠", movement: "land", zoneHint: "初始营地草地", desc: "圆滚滚的粉红小猪，在营地草地上慢悠悠散步。" },
  { id: "sheep", name: "棉花小羊", cost: 2, tier: "萌宠", movement: "land", zoneHint: "初始营地庭院", desc: "软绵绵的白毛小羊，喜欢在花丛旁边吃草打盹。" },
  { id: "chicken", name: "咯咯小鸡", cost: 2, tier: "萌宠", movement: "land", zoneHint: "小屋门口石板路", desc: "蹦蹦跳跳的小鸡，看到人会好奇地歪头打招呼。" },
  { id: "turtle", name: "海风小海龟", cost: 3, tier: "萌宠", movement: "land", zoneHint: "沙滩岸边", desc: "慢慢爬行的小海龟，最喜欢在温暖海风里晒太阳。" },
  { id: "bee", name: "嗡嗡小蜜蜂", cost: 3, tier: "萌宠", movement: "fly", zoneHint: "成长花园花丛上空", desc: "扑扇小翅膀的可爱蜜蜂，围着花园与灯柱嗡嗡飞舞。" },
  { id: "fox", name: "橘色小狐狸", cost: 4, tier: "动物", movement: "land", zoneHint: "林间花木小道", desc: "毛茸茸的橘色大尾巴狐狸，在树影间灵活巡逻。" },
  { id: "panda", name: "竹林大熊猫", cost: 4, tier: "动物", movement: "land", zoneHint: "后山花园边缘", desc: "憨态可掬的黑白大熊猫，摇摇摆摆地陪你散步。" },
  { id: "parrot", name: "彩虹小鹦鹉", cost: 4, tier: "动物", movement: "fly", zoneHint: "小屋与邮箱上空", desc: "色彩艳丽的蓝红小鹦鹉，在天空轻快盘旋欢呼。" },
  { id: "dolphin", name: "蔚蓝海豚", cost: 5, tier: "动物", movement: "swim", zoneHint: "西岸码头海面", desc: "在蔚蓝海浪中欢快游弋跃起的海豚小伙伴。" },
  { id: "snow_golem", name: "开心雪傀儡", cost: 5, tier: "动物", movement: "land", zoneHint: "北侧庭院空地", desc: "戴着笑脸南瓜头的雪人守护者，四季都在小岛等你。" },
  { id: "villager", name: "村庄掌柜", cost: 6, tier: "经典", movement: "land", zoneHint: "村庄交易所旁", desc: "精神抖擞的方块世界大鼻子掌柜，替你照看交易所。" },
  { id: "creeper", name: "友善苦力怕", cost: 7, tier: "经典", movement: "land", zoneHint: "东侧广场", desc: "早已驯服的绿色苦力怕，不爆炸只陪逛小岛！" },
  { id: "iron_golem", name: "铁傀儡守护神", cost: 8, tier: "经典", movement: "land", zoneHint: "中央喷泉广场", desc: "高大威武的钢铁巨人，全天候守护小岛营地安全。" },
  { id: "enderman", name: "酷炫末影人", cost: 8, tier: "经典", movement: "land", zoneHint: "版图沙盘旁", desc: "自带神秘紫色气质的长腿高个子，酷炫却很守规矩。" },
  { id: "ender_dragon", name: "传说末影龙", cost: 10, tier: "传说", movement: "dragon", zoneHint: "小岛高空盘旋", desc: "张开双翼在高空傲然盘旋的方块霸主，仅需 10★ 即可召唤！" },
] as const;

export type OwnedCharacterRow = {
  character_id: string;
  cost: number;
  placed: boolean;
  purchased_at: string;
};

export type WorldCharacterItemState = WorldCharacterDef & {
  owned: boolean;
  placed: boolean;
  affordable: boolean;
  gap: number;
};

export type WorldCharactersSummary = {
  ownedCount: number;
  placedCount: number;
  totalCount: number;
  maxCost: 10;
  ownedIds: string[];
  placedIds: string[];
  items: WorldCharacterItemState[];
};

export function findWorldCharacter(id: string): WorldCharacterDef | null {
  return WORLD_CHARACTER_CATALOG.find((c) => c.id === id) ?? null;
}

export function buildWorldCharactersSummary(
  balance: number,
  ownedRows: readonly OwnedCharacterRow[] = [],
): WorldCharactersSummary {
  const safeBalance = Number.isFinite(balance) ? Math.max(0, Math.floor(balance)) : 0;
  const ownedMap = new Map(ownedRows.map((r) => [r.character_id, r]));

  const items: WorldCharacterItemState[] = WORLD_CHARACTER_CATALOG.map((item) => {
    const owned = ownedMap.get(item.id);
    return {
      ...item,
      owned: Boolean(owned),
      placed: Boolean(owned?.placed),
      affordable: safeBalance >= item.cost,
      gap: Math.max(0, item.cost - safeBalance),
    };
  });

  const ownedIds = items.filter((i) => i.owned).map((i) => i.id);
  const placedIds = items.filter((i) => i.owned && i.placed).map((i) => i.id);

  return {
    ownedCount: ownedIds.length,
    placedCount: placedIds.length,
    totalCount: WORLD_CHARACTER_CATALOG.length,
    maxCost: 10,
    ownedIds,
    placedIds,
    items,
  };
}
