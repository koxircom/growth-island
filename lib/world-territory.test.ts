import { describe, expect, it } from "vitest";
import type { Dashboard } from "./model";
import { buildWorldSummary } from "./world-summary";
import { computeWorldTerritory, TERRITORY_STAGES } from "./world-territory";

function sampleDashboard(lifetimeStars: number, balanceStars: number): Dashboard {
  return {
    family: { id: "fam-1", name: "测试家庭", timezone: "Asia/Shanghai" },
    ledger_read_scope: { kind: "family", child_id: null, channel_id: "ch-1" },
    children: [
      { id: "c1", nickname: "星星", avatar: "astronaut", color: "#5f9c85", weekday_minutes: 20, weekend_minutes: 30 },
    ],
    habits: [],
    checkins: [],
    timers: [],
    rewards: [],
    redemptions: [],
    rests: [],
    star_balances: { c1: balanceStars },
    star_ledger: [
      {
        id: "sl-1",
        child_id: "c1",
        amount: lifetimeStars,
        source_type: "manual_bonus",
        source_id: "mg-1",
        created_at: "2026-11-20T04:00:00Z",
        posting_seq: 1,
        balance_before: 0,
        balance_after: lifetimeStars,
      },
    ],
    manual_star_grants: [],
  };
}

describe("computeWorldTerritory", () => {
  it("defines 7 expanding territory stages with in-hand thresholds and real facility areas", () => {
    expect(TERRITORY_STAGES.map((s) => [s.level, s.id, s.need, s.areaSqm])).toEqual([
      [1, "camp", 0, 432],
      [2, "pier", 60, 70],
      [3, "pool", 100, 180],
      [4, "court", 150, 204],
      [5, "mountain", 220, 680],
      [6, "estate", 300, 320],
      [7, "dragon", 400, 196],
    ]);
  });

  it("unlocks permanently once an in-hand balance threshold is reached", () => {
    const lv1 = computeWorldTerritory(59);
    expect(lv1.level).toBe(1);
    expect(lv1.areaSqm).toBe(432);
    expect(lv1.nextThreshold).toBe(60);
    expect(lv1.gapToNext).toBe(1);
    expect(lv1.unlockedIds).toEqual(["camp"]);

    const lv2 = computeWorldTerritory(82);
    expect(lv2.level).toBe(2);
    expect(lv2.currentId).toBe("pier");
    expect(lv2.areaSqm).toBe(502);
    expect(lv2.nextThreshold).toBe(100);
    expect(lv2.gapToNext).toBe(18);
    expect(lv2.unlockedIds).toEqual(["camp", "pier"]);

    // After spending stars from peak 155★ down to 70★, Lv.4 stays permanently unlocked.
    const spentRetention = computeWorldTerritory(70, 155, 4);
    expect(spentRetention.level).toBe(4);
    expect(spentRetention.currentId).toBe("court");
    expect(spentRetention.areaSqm).toBe(886);
    expect(spentRetention.nextThreshold).toBe(220);
    expect(spentRetention.gapToNext).toBe(150);
    expect(spentRetention.unlockedIds).toEqual(["camp", "pier", "pool", "court"]);

    const lv7 = computeWorldTerritory(410);
    expect(lv7.level).toBe(7);
    expect(lv7.currentId).toBe("dragon");
    expect(lv7.areaSqm).toBe(2082);
    expect(lv7.nextThreshold).toBeNull();
    expect(lv7.nextName).toBeNull();
    expect(lv7.gapToNext).toBe(0);
    expect(lv7.unlockedIds).toEqual(["camp", "pier", "pool", "court", "mountain", "estate", "dragon"]);
  });

  it("clamps negative and NaN values safely to level 1", () => {
    expect(computeWorldTerritory(-15).level).toBe(1);
    expect(computeWorldTerritory(Number.NaN).level).toBe(1);
    expect(computeWorldTerritory(Number.NaN).areaSqm).toBe(432);
  });

  it("attaches persisted peak-balance territory progress to buildWorldSummary", () => {
    const summary = buildWorldSummary(sampleDashboard(180, 75), "c1", "2026-11-28", undefined, {
      worldProgress: { peakBalance: 150, unlockedLevel: 4 },
    });
    expect(summary).not.toBeNull();
    expect(summary!.balance).toBe(75);
    expect(summary!.territory.level).toBe(4);
    expect(summary!.territory.currentId).toBe("court");
  });
});
