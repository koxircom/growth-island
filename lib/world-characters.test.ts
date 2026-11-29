import { describe, expect, it } from "vitest";
import { buildWorldCharactersSummary, WORLD_CHARACTER_CATALOG } from "./world-characters";

describe("3D world purchasable characters", () => {
  it("prices all 15 characters affordably between 1 and 10 stars max", () => {
    expect(WORLD_CHARACTER_CATALOG).toHaveLength(15);
    for (const c of WORLD_CHARACTER_CATALOG) {
      expect(c.cost).toBeGreaterThanOrEqual(1);
      expect(c.cost).toBeLessThanOrEqual(10);
    }
    const dragon = WORLD_CHARACTER_CATALOG.find((c) => c.id === "ender_dragon");
    expect(dragon?.cost).toBe(10);
  });

  it("computes owned, placed, and gap states cleanly", () => {
    const summary = buildWorldCharactersSummary(6, [
      { character_id: "ender_dragon", cost: 10, placed: true, purchased_at: "2026-11-29T01:00:00Z" },
      { character_id: "pig", cost: 2, placed: false, purchased_at: "2026-11-29T02:00:00Z" },
    ]);
    expect(summary.ownedCount).toBe(2);
    expect(summary.placedCount).toBe(1);
    expect(summary.placedIds).toEqual(["ender_dragon"]);
    const iron = summary.items.find((i) => i.id === "iron_golem");
    expect(iron?.affordable).toBe(false);
    expect(iron?.gap).toBe(2);
    const villager = summary.items.find((i) => i.id === "villager");
    expect(villager?.affordable).toBe(true);
    expect(villager?.gap).toBe(0);
  });
});
