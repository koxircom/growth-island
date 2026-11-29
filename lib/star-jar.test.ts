import { describe, expect, it } from "vitest";
import { resolveWishTarget, starJarBreakdown } from "./star-jar";
import type { Reward } from "./model";

describe("starJarBreakdown & wish resolution", () => {
  it("breaks balance into 10-star gems and 1-star pieces", () => {
    expect(starJarBreakdown(0)).toEqual({
      total: 0,
      bigGems: 0,
      overflowGems: 0,
      smallStars: 0,
      visualGems: 0,
      fillPercent: 0,
    });
    expect(starJarBreakdown(37)).toMatchObject({
      total: 37,
      bigGems: 3,
      overflowGems: 0,
      smallStars: 7,
      visualGems: 3,
    });
    expect(starJarBreakdown(245).visualGems).toBe(10);
    expect(starJarBreakdown(245).overflowGems).toBe(14);
  });

  it("prefers valid pinned reward, otherwise selects nearest wish", () => {
    const rewards: Reward[] = [
      { id: "r1", child_id: null, name: "看电视", cost: 20, kind: "device_time", active: true } as Reward,
      { id: "r2", child_id: null, name: "乐高", cost: 80, kind: "activity", active: true } as Reward,
    ];
    expect(resolveWishTarget(rewards, "c1", 30, "r2")).toMatchObject({
      isPinned: true,
      gap: 50,
      progressPct: 38,
      ready: false,
      reward: { id: "r2" },
    });
    expect(resolveWishTarget(rewards, "c1", 10, "missing")).toMatchObject({
      isPinned: false,
      gap: 10,
      progressPct: 50,
      reward: { id: "r1" },
    });
  });
});
