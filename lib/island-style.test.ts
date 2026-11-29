import { describe, expect, it } from "vitest";
import {
  ISLAND_CATALOG,
  defaultIslandStyle,
  islandCatalogState,
  islandDisplayName,
  resolveIslandStyle,
  validateIslandStyle,
} from "./island-style";

describe("island-style catalog and validation", () => {
  it("matches exact catalog ids and unlock thresholds", () => {
    expect(ISLAND_CATALOG.terrain.map((x) => [x.id, x.need])).toEqual([
      ["meadow", 0],
      ["sakura", 20],
      ["snow", 50],
      ["desert", 100],
    ]);
    expect(ISLAND_CATALOG.house.map((x) => [x.id, x.need])).toEqual([
      ["cabin", 0],
      ["cottage", 20],
      ["castle", 100],
    ]);
    expect(ISLAND_CATALOG.color.map((x) => [x.id, x.need])).toEqual([
      ["blue", 0],
      ["red", 0],
      ["green", 0],
      ["yellow", 0],
      ["purple", 0],
      ["white", 0],
    ]);
    expect(ISLAND_CATALOG.pet.map((x) => [x.id, x.need])).toEqual([
      ["none", 0],
      ["cat", 0],
      ["dog", 0],
      ["both", 50],
    ]);
    expect(ISLAND_CATALOG.skin.map((x) => [x.id, x.need])).toEqual([
      ["classic", 0],
      ["ruby", 20],
      ["ocean", 50],
      ["gold", 200],
    ]);
    expect(ISLAND_CATALOG.decor.map((x) => [x.id, x.need])).toEqual([
      ["lanterns", 20],
      ["fountain", 50],
      ["rainbow", 100],
      ["banner", 200],
    ]);
  });

  it("provides distinct default styles per child index", () => {
    expect(defaultIslandStyle(0)).toEqual({
      v: 1,
      name: "",
      terrain: "meadow",
      house: "cabin",
      color: "blue",
      pet: "cat",
      skin: "classic",
      decor: [],
    });
    expect(defaultIslandStyle(1)).toEqual({
      v: 1,
      name: "",
      terrain: "meadow",
      house: "cabin",
      color: "red",
      pet: "dog",
      skin: "classic",
      decor: [],
    });
    expect(islandDisplayName({ name: "" }, "星星")).toBe("星星的小岛");
    expect(islandDisplayName({ name: "红石城堡" }, "星星")).toBe("红石城堡");
  });

  it("rejects locked items based on lifetime earned stars without spending stars", () => {
    const styleWithSakura = { ...defaultIslandStyle(0), terrain: "sakura" as const };
    expect(validateIslandStyle(styleWithSakura, 19)).toEqual({ ok: false, error: "island_item_locked" });
    expect(validateIslandStyle(styleWithSakura, 20)).toEqual({ ok: true, style: styleWithSakura });

    const withGold = { ...defaultIslandStyle(0), skin: "gold" as const, decor: ["lanterns", "banner"] as const };
    expect(validateIslandStyle(withGold, 199)).toEqual({ ok: false, error: "island_item_locked" });
    expect(validateIslandStyle(withGold, 200)).toMatchObject({ ok: true });
  });

  it("rejects invalid shapes, unknown options, duplicate decor, and unsafe/long names", () => {
    expect(validateIslandStyle(null, 300)).toEqual({ ok: false, error: "invalid_island_style" });
    expect(validateIslandStyle({ ...defaultIslandStyle(0), terrain: "lava" }, 300)).toEqual({
      ok: false,
      error: "invalid_island_style",
    });
    expect(validateIslandStyle({ ...defaultIslandStyle(0), decor: ["lanterns", "lanterns"] }, 300)).toEqual({
      ok: false,
      error: "invalid_island_style",
    });
    expect(validateIslandStyle({ ...defaultIslandStyle(0), name: "1234567890123" }, 300)).toEqual({
      ok: false,
      error: "invalid_island_style",
    });
    expect(validateIslandStyle({ ...defaultIslandStyle(0), name: "<script>" }, 300)).toEqual({
      ok: false,
      error: "invalid_island_style",
    });
    expect(validateIslandStyle({ ...defaultIslandStyle(0), name: "ok\u0007" }, 300)).toEqual({
      ok: false,
      error: "invalid_island_style",
    });
  });

  it("drops unknown or locked saved fields safely in resolveIslandStyle", () => {
    const resolved = resolveIslandStyle(
      {
        v: 1,
        name: "  我的雪堡  ",
        terrain: "desert",
        house: "cottage",
        color: "purple",
        pet: "both",
        skin: "gold",
        decor: ["lanterns", "rainbow", "unknown"],
      },
      25,
      1,
    );
    expect(resolved).toEqual({
      v: 1,
      name: "我的雪堡",
      terrain: "meadow",
      house: "cottage",
      color: "purple",
      pet: "dog",
      skin: "classic",
      decor: ["lanterns"],
    });
  });

  it("computes catalog unlock booleans by lifetime earned stars", () => {
    const at55 = islandCatalogState(55);
    expect(at55.terrain.map((t) => [t.id, t.unlocked])).toEqual([
      ["meadow", true],
      ["sakura", true],
      ["snow", true],
      ["desert", false],
    ]);
    expect(at55.pet.find((p) => p.id === "both")?.unlocked).toBe(true);
    expect(at55.decor.map((d) => [d.id, d.unlocked])).toEqual([
      ["lanterns", true],
      ["fountain", true],
      ["rainbow", false],
      ["banner", false],
    ]);
  });
});
