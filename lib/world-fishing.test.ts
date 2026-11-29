import { describe, expect, it } from "vitest";
import {
  buildWorldFishingSummary,
  FISHING_CATALOG,
  FISHING_RODS,
  fishingOddsForBalance,
  fishingRodForBalance,
} from "./world-fishing";

describe("randomized Star Fishing & tiered rods", () => {
  it("defines 12 named fish species and 5 tiered fishing rods", () => {
    expect(FISHING_CATALOG).toHaveLength(12);
    expect(FISHING_RODS).toHaveLength(5);
    for (let i = 1; i < FISHING_RODS.length; i++) {
      expect(FISHING_RODS[i].minBalance).toBeGreaterThan(FISHING_RODS[i - 1].minBalance);
    }
    for (const fish of FISHING_CATALOG) {
      expect(fish.name.length).toBeGreaterThanOrEqual(3);
      expect(fish.maxCm).toBeGreaterThan(fish.minCm);
      expect(fish.maxGrams).toBeGreaterThan(fish.minGrams);
      expect(fish.stars).toBeGreaterThanOrEqual(0);
      expect(fish.stars).toBeLessThanOrEqual(5);
    }
  });

  it("auto-equips stronger rods and unlocks higher-rarity species by in-hand star balance", () => {
    expect(fishingRodForBalance(15).id).toBe("rod_bamboo");
    expect(fishingRodForBalance(45).id).toBe("rod_bronze");
    expect(fishingRodForBalance(72).id).toBe("rod_emerald");
    expect(fishingRodForBalance(85).id).toBe("rod_amethyst");
    expect(fishingRodForBalance(240).id).toBe("rod_dragon");

    const sum72 = buildWorldFishingSummary(72, "2026-11-29", []);
    expect(sum72.currentRod.name).toBe("翡翠秘银竿");
    expect(sum72.nextRod?.name).toBe("紫晶星辉竿");
    expect(sum72.rods.filter((r) => r.unlocked)).toHaveLength(3);
    expect(sum72.speciesProgress.find((s) => s.id === "gold_bream")?.rodUnlocked).toBe(true);
    expect(sum72.speciesProgress.find((s) => s.id === "star_whale")?.rodUnlocked).toBe(true);
    expect(sum72.speciesProgress.find((s) => s.id === "dragon_arowana")?.rodUnlocked).toBe(false);
  });

  it("monotonically improves star probability, big-fish chance, expected stars, and size boost as balance grows", () => {
    const samples = [0, 20, 40, 60, 80, 120, 200].map((bal) => fishingOddsForBalance(bal));
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i].starChancePct).toBeGreaterThanOrEqual(samples[i - 1].starChancePct);
      expect(samples[i].bigFishChancePct).toBeGreaterThanOrEqual(samples[i - 1].bigFishChancePct);
      expect(samples[i].expectedStars).toBeGreaterThan(samples[i - 1].expectedStars);
      expect(samples[i].sizeBoostPct).toBeGreaterThanOrEqual(samples[i - 1].sizeBoostPct);
      const totalWeights =
        samples[i].weights.stars0 +
        samples[i].weights.stars1 +
        samples[i].weights.stars2 +
        samples[i].weights.stars3 +
        samples[i].weights.stars4 +
        samples[i].weights.stars5;
      expect(totalWeights).toBe(100);
    }
  });

  it("tracks daily reward eligibility, auto-fishing toggle, recent offline catch, and biggest specimen records", () => {
    const before = buildWorldFishingSummary(82, "2026-11-29", []);
    expect(before.autoFishingEnabled).toBe(true);
    expect(before.canRewardToday).toBe(true);
    expect(before.recentOfflineCatch).toBeNull();
    expect(before.caughtSpeciesCount).toBe(0);
    expect(before.odds.starChancePct).toBe(70);

    const after = buildWorldFishingSummary(
      85,
      "2026-11-29",
      [
        {
          id: "f1",
          day: "2026-11-29",
          is_rewarded: true,
          source: "idle_auto",
          fish_id: "gold_bream",
          fish_name: "黄金皇冠鲷",
          rarity: "epic",
          size_cm: 112,
          weight_g: 8400,
          stars_awarded: 3,
          created_at: "2026-11-29T03:00:00Z",
        },
        {
          id: "f0",
          day: "2026-11-28",
          is_rewarded: true,
          source: "offline_auto",
          fish_id: "moon_koi",
          fish_name: "月光锦鲤",
          rarity: "rare",
          size_cm: 66,
          weight_g: 2800,
          stars_awarded: 2,
          created_at: "2026-11-29T01:00:00Z",
        },
      ],
      false,
    );
    expect(after.autoFishingEnabled).toBe(false);
    expect(after.canRewardToday).toBe(false);
    expect(after.caughtSpeciesCount).toBe(2);
    expect(after.totalStarEarned).toBe(5);
    expect(after.biggestCatch?.fish_name).toBe("黄金皇冠鲷");
    expect(after.recentOfflineCatch?.id).toBe("f0");
    expect(after.speciesProgress.find((s) => s.id === "dragon_arowana")?.rodUnlocked).toBe(true);
  });
});
