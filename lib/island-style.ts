export type IslandTerrain = "meadow" | "sakura" | "snow" | "desert";
export type IslandHouse = "cabin" | "cottage" | "castle";
export type IslandColor = "red" | "blue" | "green" | "yellow" | "purple" | "white";
export type IslandPet = "none" | "cat" | "dog" | "both";
export type IslandSkin = "classic" | "ruby" | "ocean" | "gold";
export type IslandDecor = "lanterns" | "fountain" | "rainbow" | "banner";

export type IslandStyle = {
  v: 1;
  name: string;
  terrain: IslandTerrain;
  house: IslandHouse;
  color: IslandColor;
  pet: IslandPet;
  skin: IslandSkin;
  decor: IslandDecor[];
};

export type IslandOption<T extends string = string> = {
  id: T;
  label: string;
  need: number;
};

export const ISLAND_CATALOG = {
  terrain: [
    { id: "meadow", label: "青青草原", need: 0 },
    { id: "sakura", label: "樱花小丘", need: 20 },
    { id: "snow", label: "冰雪奇境", need: 50 },
    { id: "desert", label: "金色绿洲", need: 100 },
  ] as readonly IslandOption<IslandTerrain>[],
  house: [
    { id: "cabin", label: "温暖木屋", need: 0 },
    { id: "cottage", label: "白砖小屋", need: 20 },
    { id: "castle", label: "石堡高塔", need: 100 },
  ] as readonly IslandOption<IslandHouse>[],
  color: [
    { id: "blue", label: "海风蓝", need: 0 },
    { id: "red", label: "草莓红", need: 0 },
    { id: "green", label: "森林绿", need: 0 },
    { id: "yellow", label: "向日葵黄", need: 0 },
    { id: "purple", label: "葡萄紫", need: 0 },
    { id: "white", label: "奶油白", need: 0 },
  ] as readonly IslandOption<IslandColor>[],
  pet: [
    { id: "none", label: "暂时独处", need: 0 },
    { id: "cat", label: "小橘猫", need: 0 },
    { id: "dog", label: "小柴犬", need: 0 },
    { id: "both", label: "猫狗双全", need: 50 },
  ] as readonly IslandOption<IslandPet>[],
  skin: [
    { id: "classic", label: "经典绿帽衫", need: 0 },
    { id: "ruby", label: "红宝石冒险家", need: 20 },
    { id: "ocean", label: "海风冲锋衣", need: 50 },
    { id: "gold", label: "黄金大探险", need: 200 },
  ] as readonly IslandOption<IslandSkin>[],
  decor: [
    { id: "lanterns", label: "大道灯柱", need: 20 },
    { id: "fountain", label: "白石喷泉", need: 50 },
    { id: "rainbow", label: "七色彩虹桥", need: 100 },
    { id: "banner", label: "黄金庆典旗", need: 200 },
  ] as readonly IslandOption<IslandDecor>[],
} as const;

export type IslandCatalogCategory = keyof typeof ISLAND_CATALOG;

export type IslandCatalogOptionState<T extends string = string> = IslandOption<T> & {
  unlocked: boolean;
};

export type IslandCatalogState = {
  terrain: IslandCatalogOptionState<IslandTerrain>[];
  house: IslandCatalogOptionState<IslandHouse>[];
  color: IslandCatalogOptionState<IslandColor>[];
  pet: IslandCatalogOptionState<IslandPet>[];
  skin: IslandCatalogOptionState<IslandSkin>[];
  decor: IslandCatalogOptionState<IslandDecor>[];
};

function needMap<T extends string>(options: readonly IslandOption<T>[]): Map<T, number> {
  return new Map(options.map((opt) => [opt.id, opt.need]));
}

const NEED_TERRAIN = needMap(ISLAND_CATALOG.terrain);
const NEED_HOUSE = needMap(ISLAND_CATALOG.house);
const NEED_COLOR = needMap(ISLAND_CATALOG.color);
const NEED_PET = needMap(ISLAND_CATALOG.pet);
const NEED_SKIN = needMap(ISLAND_CATALOG.skin);
const NEED_DECOR = needMap(ISLAND_CATALOG.decor);

function safeStars(lifetime: number): number {
  return Number.isFinite(lifetime) ? Math.max(0, Math.floor(lifetime)) : 0;
}

function cleanIslandName(raw: unknown): { ok: true; value: string } | { ok: false } {
  if (raw === undefined || raw === null) return { ok: true, value: "" };
  if (typeof raw !== "string") return { ok: false };
  const trimmed = raw.trim();
  if ([...trimmed].length > 12) return { ok: false };
  if (/[\u0000-\u001f\u007f<>]/.test(trimmed)) return { ok: false };
  return { ok: true, value: trimmed };
}

export function defaultIslandStyle(childIndex = 0): IslandStyle {
  return {
    v: 1,
    name: "",
    terrain: "meadow",
    house: "cabin",
    color: childIndex === 1 ? "red" : "blue",
    pet: childIndex === 1 ? "dog" : "cat",
    skin: "classic",
    decor: [],
  };
}

export type ValidateIslandStyleResult =
  | { ok: true; style: IslandStyle }
  | { ok: false; error: "invalid_island_style" | "island_item_locked" };

export function validateIslandStyle(raw: unknown, lifetime: number): ValidateIslandStyleResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "invalid_island_style" };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.v !== undefined && obj.v !== 1) {
    return { ok: false, error: "invalid_island_style" };
  }

  const nameRes = cleanIslandName(obj.name);
  if (!nameRes.ok) return { ok: false, error: "invalid_island_style" };

  if (
    typeof obj.terrain !== "string" ||
    !NEED_TERRAIN.has(obj.terrain as IslandTerrain) ||
    typeof obj.house !== "string" ||
    !NEED_HOUSE.has(obj.house as IslandHouse) ||
    typeof obj.color !== "string" ||
    !NEED_COLOR.has(obj.color as IslandColor) ||
    typeof obj.pet !== "string" ||
    !NEED_PET.has(obj.pet as IslandPet) ||
    typeof obj.skin !== "string" ||
    !NEED_SKIN.has(obj.skin as IslandSkin) ||
    !Array.isArray(obj.decor)
  ) {
    return { ok: false, error: "invalid_island_style" };
  }

  const seenDecor = new Set<IslandDecor>();
  for (const item of obj.decor) {
    if (typeof item !== "string" || !NEED_DECOR.has(item as IslandDecor) || seenDecor.has(item as IslandDecor)) {
      return { ok: false, error: "invalid_island_style" };
    }
    seenDecor.add(item as IslandDecor);
  }

  const stars = safeStars(lifetime);
  const terrain = obj.terrain as IslandTerrain;
  const house = obj.house as IslandHouse;
  const color = obj.color as IslandColor;
  const pet = obj.pet as IslandPet;
  const skin = obj.skin as IslandSkin;

  if (
    stars < (NEED_TERRAIN.get(terrain) ?? Infinity) ||
    stars < (NEED_HOUSE.get(house) ?? Infinity) ||
    stars < (NEED_COLOR.get(color) ?? Infinity) ||
    stars < (NEED_PET.get(pet) ?? Infinity) ||
    stars < (NEED_SKIN.get(skin) ?? Infinity)
  ) {
    return { ok: false, error: "island_item_locked" };
  }

  for (const d of seenDecor) {
    if (stars < (NEED_DECOR.get(d) ?? Infinity)) {
      return { ok: false, error: "island_item_locked" };
    }
  }

  const normalizedDecor = ISLAND_CATALOG.decor.map((o) => o.id).filter((id) => seenDecor.has(id));
  return {
    ok: true,
    style: {
      v: 1,
      name: nameRes.value,
      terrain,
      house,
      color,
      pet,
      skin,
      decor: normalizedDecor,
    },
  };
}

export function resolveIslandStyle(saved: unknown, lifetime: number, childIndex = 0): IslandStyle {
  const fallback = defaultIslandStyle(childIndex);
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return fallback;
  const obj = saved as Record<string, unknown>;
  const stars = safeStars(lifetime);
  const nameRes = cleanIslandName(obj.name);

  const pick = <T extends string>(val: unknown, map: Map<T, number>, def: T): T =>
    typeof val === "string" && map.has(val as T) && stars >= (map.get(val as T) ?? Infinity) ? (val as T) : def;

  const decorSet = new Set<IslandDecor>();
  if (Array.isArray(obj.decor)) {
    for (const d of obj.decor) {
      if (typeof d === "string" && NEED_DECOR.has(d as IslandDecor) && stars >= (NEED_DECOR.get(d as IslandDecor) ?? Infinity)) {
        decorSet.add(d as IslandDecor);
      }
    }
  }

  return {
    v: 1,
    name: nameRes.ok ? nameRes.value : "",
    terrain: pick(obj.terrain, NEED_TERRAIN, fallback.terrain),
    house: pick(obj.house, NEED_HOUSE, fallback.house),
    color: pick(obj.color, NEED_COLOR, fallback.color),
    pet: pick(obj.pet, NEED_PET, fallback.pet),
    skin: pick(obj.skin, NEED_SKIN, fallback.skin),
    decor: ISLAND_CATALOG.decor.map((o) => o.id).filter((id) => decorSet.has(id)),
  };
}

export function islandCatalogState(lifetime: number): IslandCatalogState {
  const stars = safeStars(lifetime);
  const mapCat = <T extends string>(list: readonly IslandOption<T>[]): IslandCatalogOptionState<T>[] =>
    list.map((o) => ({ ...o, unlocked: stars >= o.need }));
  return {
    terrain: mapCat(ISLAND_CATALOG.terrain),
    house: mapCat(ISLAND_CATALOG.house),
    color: mapCat(ISLAND_CATALOG.color),
    pet: mapCat(ISLAND_CATALOG.pet),
    skin: mapCat(ISLAND_CATALOG.skin),
    decor: mapCat(ISLAND_CATALOG.decor),
  };
}

export function islandDisplayName(style: Pick<IslandStyle, "name">, nickname: string): string {
  const trimmed = style.name.trim();
  return trimmed || `${nickname}的小岛`;
}
