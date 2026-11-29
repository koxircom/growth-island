import { describe, expect, it, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Dashboard, Reward } from "./model";
import { PENALTY_INTRO_TEXT, PENALTY_RECORDED_VOICE, penaltyExplanation } from "./penalty-explanation";
import { redemptionUndoSecondsLeft } from "./redemption-undo-window";
import { childRewards, rewardStarGap, starEnoughRewards } from "./reward-shelf";
import { rewardTemplateName, rewardTemplates } from "./reward-templates";
import {
  redemptionSavingsImpact,
  SAVINGS_ARRIVED_VOICE,
  SAVINGS_DROP_WARNING_VOICE,
  SAVINGS_TIERS,
  SAVINGS_VAULT_VOICE,
  savingsAwardForAverage,
  savingsWeekBounds,
  weeklySavingsPreview,
} from "./savings-interest";
import {
  getPinnedWishId,
  resolveWishTarget,
  setPinnedWishId,
  starJarBreakdown,
} from "./star-jar";
import { activeStarRule, starDeductionRemaining, starTimezonePreview } from "./star-rules";
import { buildWorldCharactersSummary, findWorldCharacter, WORLD_CHARACTER_CATALOG } from "./world-characters";
import {
  buildWorldFishingSummary,
  FISHING_CATALOG,
  FISHING_RODS,
  fishingOddsForBalance,
  fishingRodForBalance,
} from "./world-fishing";
import { buildWorldSummary } from "./world-summary";
import { computeWorldTerritory, TERRITORY_STAGES, territoryLevelForStars } from "./world-territory";

function makeWorldDash(overrides: Partial<Dashboard> = {}): Dashboard {
  return {
    family: { id: "f1", name: "方块之家", timezone: "Asia/Shanghai" },
    ledger_read_scope: { kind: "parent", child_id: null, channel_id: "p" },
    children: [
      { id: "c1", nickname: "星星", avatar: "astronaut", color: "#4b8977", weekday_minutes: 20, weekend_minutes: 30 },
      { id: "c2", nickname: "月亮", avatar: "sprout", color: "#7aa772", weekday_minutes: 20, weekend_minutes: 30 },
    ],
    habits: [],
    checkins: [],
    timers: [],
    rewards: [],
    redemptions: [],
    rests: [],
    star_balances: { c1: 76, c2: 54 },
    star_rule_versions: [
      {
        id: "r1",
        epoch_id: "ep1",
        revision: 1,
        child_id: "c1",
        timezone: "Asia/Shanghai",
        effective_day: "2026-11-01",
        effective_week: "2026-10-26",
        deduction_limit: 3,
        streak_enabled: true,
        savings_enabled: true,
        habit_ids: [],
        created_at: "2026-11-01T00:00:00Z",
      },
    ],
    star_rule_transitions: [],
    star_adjustments: [],
    star_ledger: [
      { id: "l1", child_id: "c1", amount: 76, source_type: "checkin", source_id: "chk1", created_at: "2026-11-23T02:00:00Z", posting_seq: 1, balance_before: 0, balance_after: 76 },
    ],
    manual_star_grants: [],
    custom_badges: [],
    ...overrides,
  } as unknown as Dashboard;
}

describe("feature matrix: rewards shelf, redemption undo, penalties, star rules, savings & star jar", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("filters child/family rewards, calculates gaps, formats templates, and enforces 8s undo window", () => {
    const rewards: Reward[] = [
      { id: "r1", name: "冰淇淋", cost: 10, child_id: null, active: true },
      { id: "r2", name: "乐高", cost: 60, child_id: "c1", active: true },
      { id: "r3", name: "妹妹专属", cost: 5, child_id: "c2", active: true },
      { id: "r4", name: "已下架", cost: 1, child_id: null, active: false },
    ];
    expect(childRewards(rewards, "c1").map((r) => r.id)).toEqual(["r1", "r2"]);
    expect(starEnoughRewards(childRewards(rewards, "c1"), 20).map((r) => r.id)).toEqual(["r1"]);
    expect(rewardStarGap(20, 60)).toBe(40);
    expect(rewardStarGap(Number.NaN, 10)).toBeNull();
    expect(rewardStarGap(10, -1)).toBeNull();

    expect(rewardTemplates.length).toBeGreaterThanOrEqual(9);
    expect(rewardTemplateName("看电视", 15)).toBe("看电视（15分钟）");
    expect(() => rewardTemplateName("看电视", 0)).toThrow("invalid_reward_minutes");
    expect(() => rewardTemplateName("看电视", 181)).toThrow("invalid_reward_minutes");

    const createdAt = "2026-11-29T10:00:00.000Z";
    const t0 = Date.parse(createdAt);
    expect(redemptionUndoSecondsLeft(createdAt, null)).toBe(0);
    expect(redemptionUndoSecondsLeft(createdAt, t0)).toBe(8);
    expect(redemptionUndoSecondsLeft(createdAt, t0 + 7500)).toBe(1);
    expect(redemptionUndoSecondsLeft(createdAt, t0 + 8000)).toBe(0);
    expect(redemptionUndoSecondsLeft(createdAt, t0 - 1000)).toBe(0);
  });

  it("computes penalty explanations, unlimited deduction allowance, timezone migration preview, and star jar pinned wish", () => {
    expect(PENALTY_INTRO_TEXT).toContain("扣星");
    expect(PENALTY_RECORDED_VOICE).toContain("约定");
    expect(penaltyExplanation({ name: "抢玩具", stars: 1, description: "主动归还" })).toBe("抢玩具，扣1颗星星。主动归还");

    const now = new Date("2026-11-29T08:00:00Z");
    const dash = makeWorldDash({
      star_adjustments: [
        { id: "d1", child_id: "c1", kind: "deduction", amount: -1, reason: "测试", related_id: null, rule_id: "r1", period_day: "2026-11-29", timezone: "Asia/Shanghai", habit_id: null, detail: {}, created_at: "2026-11-29T07:00:00Z" },
        { id: "d2", child_id: "c1", kind: "deduction", amount: -1, reason: "测试2", related_id: null, rule_id: "r1", period_day: "2026-11-29", timezone: "Asia/Shanghai", habit_id: null, detail: {}, created_at: "2026-11-29T07:30:00Z" },
      ],
    });
    expect(activeStarRule(dash, "c1", "day", now)?.id).toBe("r1");
    expect(starDeductionRemaining(dash, "c1", now)).toBe(Number.POSITIVE_INFINITY);
    const tzPreview = starTimezonePreview(dash, "America/New_York", now);
    expect(tzPreview).toHaveLength(1);
    expect(tzPreview?.[0].day).toBe("2026-11-30");
    expect(starTimezonePreview(dash, "Invalid/Zone", now)).toBeNull();

    expect(starJarBreakdown(76)).toEqual({
      total: 76,
      bigGems: 7,
      smallStars: 6,
      visualGems: 7,
      overflowGems: 0,
      fillPercent: 76,
    });
    expect(starJarBreakdown(135)).toMatchObject({ bigGems: 13, visualGems: 10, overflowGems: 3, fillPercent: 100 });

    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
    setPinnedWishId("c1", "w2");
    expect(getPinnedWishId("c1")).toBe("w2");
    const rewards: Reward[] = [
      { id: "w1", name: "小贴纸", cost: 10, child_id: null, active: true },
      { id: "w2", name: "故事书", cost: 90, child_id: "c1", active: true },
    ];
    expect(resolveWishTarget(rewards, "c1", 76, getPinnedWishId("c1"))).toMatchObject({
      isPinned: true,
      gap: 14,
      ready: false,
    });
    expect(resolveWishTarget(rewards, "c1", 76, null)?.reward.id).toBe("w2");
  });

  it("evaluates weekly savings interest tiers and tier-drop impact on redemption", () => {
    expect(SAVINGS_TIERS.map((t) => [t.threshold, t.award])).toEqual([
      [20, 1],
      [40, 2],
      [60, 3],
      [80, 4],
      [100, 6],
    ]);
    expect(savingsAwardForAverage(19.9)).toBe(0);
    expect(savingsAwardForAverage(60)).toBe(3);
    expect(savingsAwardForAverage(100)).toBe(6);
    expect(SAVINGS_VAULT_VOICE).toContain("存星利息");
    expect(SAVINGS_ARRIVED_VOICE).toContain("到账");
    expect(SAVINGS_DROP_WARNING_VOICE).toContain("周一");
    expect(savingsWeekBounds("2026-11-29")).toMatchObject({
      weekStart: "2026-11-23",
      weekEnd: "2026-11-29",
      payoutDay: "2026-11-30",
      daysRemaining: 0,
    });

    const dash = makeWorldDash();
    const preview = weeklySavingsPreview(dash, "c1", "2026-11-29");
    expect(preview.visible).toBe(true);
    expect(preview.reconciled).toBe(true);
    expect(preview.projectedAverage).toBe(76);
    expect(preview.projectedAward).toBe(3);

    const impact = redemptionSavingsImpact(dash, "c1", "2026-11-29", 30);
    expect(impact.dropsTier).toBe(true);
    expect(impact.crossedThreshold).toBe(60);
    expect(impact.afterAward).toBe(3);
    expect(impact.lostNextWeek).toBe(1);
  });
});

describe("feature matrix: 3D world characters (<=10★), fishing codex icons, rods & territory", () => {
  it("enforces <=10★ pricing for all 15 characters and tracks owned/placed states", () => {
    expect(WORLD_CHARACTER_CATALOG).toHaveLength(15);
    expect(WORLD_CHARACTER_CATALOG.every((c) => c.cost >= 1 && c.cost <= 10)).toBe(true);
    expect(findWorldCharacter("ender_dragon")?.cost).toBe(10);
    expect(findWorldCharacter("non_existent")).toBeNull();

    const summary = buildWorldCharactersSummary(7, [
      { character_id: "pig", cost: 2, placed: true, purchased_at: "2026-11-28T01:00:00Z" },
    ]);
    expect(summary.maxCost).toBe(10);
    expect(summary.ownedCount).toBe(1);
    expect(summary.placedCount).toBe(1);
    expect(summary.items.find((i) => i.id === "creeper")?.affordable).toBe(true);
    expect(summary.items.find((i) => i.id === "ender_dragon")?.gap).toBe(3);
  });

  it("validates 5 auto-upgrading rods, 12 fish species, and matching SVG codex artwork in fish-art.js", () => {
    expect(FISHING_RODS).toHaveLength(5);
    expect(fishingRodForBalance(0).id).toBe("rod_bamboo");
    expect(fishingRodForBalance(39).id).toBe("rod_bamboo");
    expect(fishingRodForBalance(40).id).toBe("rod_bronze");
    expect(fishingRodForBalance(60).id).toBe("rod_emerald");
    expect(fishingRodForBalance(80).id).toBe("rod_amethyst");
    expect(fishingRodForBalance(200).id).toBe("rod_dragon");

    const odds76 = fishingOddsForBalance(76);
    expect(odds76.sizeBoostPct).toBe(7);
    expect(odds76.nextBoostAt).toBe(80);
    expect(odds76.maxPossibleStars).toBe(4);

    const summary = buildWorldFishingSummary(76, "2026-11-29", []);
    expect(summary.currentRod.id).toBe("rod_emerald");
    expect(summary.nextRod?.id).toBe("rod_amethyst");
    expect(summary.speciesProgress).toHaveLength(12);
    expect(summary.speciesProgress.filter((s) => s.rodUnlocked)).toHaveLength(11);

    const fishArtJs = readFileSync(join(process.cwd(), "public/world/world/plugins/growth-island/fish-art.js"), "utf8");
    for (const species of FISHING_CATALOG) {
      expect(fishArtJs).toContain(`${species.id}:`);
    }
    for (const rod of FISHING_RODS) {
      expect(fishArtJs).toContain(`${rod.id}:`);
    }
    expect(fishArtJs).toContain("fishArtDataUrl");
  });

  it("keeps territory permanently unlocked at peak progress and builds complete WorldSummary", () => {
    expect(TERRITORY_STAGES).toHaveLength(7);
    expect(territoryLevelForStars(76)).toBe(2);
    const territory = computeWorldTerritory(54, 105, 3);
    expect(territory.level).toBe(3);
    expect(territory.unlockedIds).toEqual(["camp", "pier", "pool"]);

    const summary = buildWorldSummary(makeWorldDash(), "c1", "2026-11-29", "ocean", {
      worldProgress: { peakBalance: 76, unlockedLevel: 2, autoFishingEnabled: true },
    });
    expect(summary?.balance).toBe(76);
    expect(summary?.fishing.currentRod.id).toBe("rod_emerald");
    expect(summary?.territory.level).toBe(2);
    expect(summary?.characters.maxCost).toBe(10);

    const mobArtJs = readFileSync(join(process.cwd(), "public/world/world/plugins/growth-island/mob-art.js"), "utf8");
    for (const mob of WORLD_CHARACTER_CATALOG) {
      expect(mobArtJs).toContain(`${mob.id}:`);
    }
    expect(mobArtJs).toContain("mobArtDataUrl");
    const worldPluginJs = readFileSync(join(process.cwd(), "public/world/world/plugins/growth-island/index.js"), "utf8");
    expect(worldPluginJs).toContain("gi-mob-art");
    expect(worldPluginJs).toContain("mobArtDataUrl");
  });
});
