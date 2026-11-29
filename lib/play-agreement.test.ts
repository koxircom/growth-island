import { describe, expect, it } from "vitest";
import {
  availableDeviceSeconds,
  calculatePlayCharge,
  DEFAULT_PLAY_RATES,
  describePlaySelectionSpeech,
  formatAutoExchangeSummary,
  maxAutoExchangeSeconds,
  playDurationSeconds,
  resolveDeviceExchangeRate,
  resolvedPlayRates,
  timerActivityTitle,
} from "./play-agreement";
import { pendingReviewCount } from "./review-display";
import { ledgerDescription } from "./star-ledger";
import { isJournaledMutation } from "./pending-mutations";
import type { Dashboard, Timer } from "./model";

describe("v1.4.0 play agreement rates, inventory-first deduction, and backfill", () => {
  it("computes inventory-first usage and integer-ceiling star shortfall across distinct rates", () => {
    const tabletRate = DEFAULT_PLAY_RATES.find((r) => r.activity_type === "tablet")!; // 10★ / 45m
    const switchRate = DEFAULT_PLAY_RATES.find((r) => r.activity_type === "switch")!; // 10★ / 60m
    const tvRate = DEFAULT_PLAY_RATES.find((r) => r.activity_type === "tv")!; // 6★ / 45m

    // 45 minutes on tablet with 0 inventory => ceil(45 * 10 / 45) = 10 stars
    const tabletZero = calculatePlayCharge(45 * 60, 0, tabletRate, 56);
    expect(tabletZero).toEqual({
      requestedSeconds: 2700,
      availableInventorySeconds: 0,
      inventoryUsedSeconds: 0,
      shortfallSeconds: 2700,
      starsCost: 10,
      grantSeconds: 2700,
      surplusSeconds: 0,
      resultingInventorySeconds: 0,
      currentStars: 56,
      remainingStars: 46,
      affordable: true,
    });

    // 45 minutes on tablet vs switch vs tv with 0 inventory
    const switchZero = calculatePlayCharge(60 * 60, 0, switchRate, 56);
    expect(switchZero.starsCost).toBe(10);

    // 60 minutes on switch with 120m inventory => 60m inventory, 0 stars
    const switchInv = calculatePlayCharge(60 * 60, 7200, switchRate, 74);
    expect(switchInv.inventoryUsedSeconds).toBe(3600);
    expect(switchInv.shortfallSeconds).toBe(0);
    expect(switchInv.starsCost).toBe(0);

    // Partial inventory: 45m TV requested with 15m inventory => 15m inventory + ceil(30m * 6 / 45m) = 4 stars
    const tvPartial = calculatePlayCharge(45 * 60, 15 * 60, tvRate, 3);
    expect(tvPartial.inventoryUsedSeconds).toBe(900);
    expect(tvPartial.shortfallSeconds).toBe(1800);
    expect(tvPartial.starsCost).toBe(4);
    expect(tvPartial.affordable).toBe(false);
  });

  it("validates 1..180 integer minutes and resolves visible default rates (without duplicate game) with device linkage", () => {
    expect(playDurationSeconds("20")).toBe(1200);
    expect(playDurationSeconds("180")).toBe(10800);
    expect(playDurationSeconds("0")).toBeNull();
    expect(playDurationSeconds("181")).toBeNull();
    expect(playDurationSeconds("12.5")).toBeNull();

    const rates = resolvedPlayRates({
      devices: [
        { id: "dev-pad", name: "平板", active: true },
        { id: "dev-sw", name: "Switch", active: true },
        { id: "dev-tv", name: "电视", active: true },
      ],
      play_agreement_rates: [],
    });
    expect(rates.map((r) => r.activity_type)).toEqual(["tablet", "switch", "tv"]);
    expect(rates.find((r) => r.activity_type === "tablet")).toMatchObject({
      stars_per_unit: 10,
      unit_minutes: 45,
      default_minutes: 45,
      device_id: "dev-pad",
    });
    expect(rates.find((r) => r.activity_type === "switch")).toMatchObject({
      stars_per_unit: 10,
      unit_minutes: 60,
      default_minutes: 60,
      device_id: "dev-sw",
    });
    expect(rates.find((r) => r.activity_type === "tv")).toMatchObject({
      stars_per_unit: 6,
      unit_minutes: 45,
      default_minutes: 45,
      device_id: "dev-tv",
    });
    expect(rates.find((r) => r.activity_type === "game")).toBeUndefined();

    expect(
      availableDeviceSeconds(
        {
          device_time_balances: [
            { child_id: "c1", device_id: "dev-pad", balance_seconds: 900 },
          ],
        },
        "c1",
        "dev-pad",
      ),
    ).toBe(900);
  });

  it("formats timer activity titles, speech summaries, pending review counts, ledger descriptions, and mutation journals", () => {
    expect(timerActivityTitle({ kind: "focus" } as Timer)).toBe("专注训练");
    expect(timerActivityTitle({ kind: "game", activity_type: "tablet", activity_label: "平板" } as Timer)).toBe("平板约定");
    expect(timerActivityTitle({ kind: "game", activity_type: "game", activity_label: "游戏" } as Timer)).toBe("游戏约定");

    const speech = describePlaySelectionSpeech({
      kind: "game",
      minutes: 45,
      activityLabel: "平板",
      previews: [
        {
          nickname: "星星",
          preview: calculatePlayCharge(2700, 0, DEFAULT_PLAY_RATES[0], 74),
        },
      ],
    });
    expect(speech).toContain("星星");
    expect(speech).toContain("平板");
    expect(speech).toContain("45 分钟");
    expect(speech).toContain("10 颗星星");

    const dash = {
      family: { id: "f1", name: "家", timezone: "Asia/Shanghai" },
      children: [{ id: "c1", nickname: "哥哥", avatar: "star", color: "#4b8977", weekday_minutes: 20, weekend_minutes: 30 }],
      habits: [],
      checkins: [],
      timers: [
        {
          id: "tm-1",
          child_id: "c1",
          kind: "game",
          target_seconds: 1200,
          started_at: "2026-11-28T10:00:00Z",
          paused_at: null,
          paused_seconds: 0,
          ended_at: null,
          actual_seconds: 0,
          status: "running",
          activity_type: "tablet",
          activity_label: "平板",
        },
      ],
      rewards: [],
      redemptions: [{ id: "rd-1", child_id: "c1", reward_id: "rw-1", status: "approved", cost: 6, created_at: "2026-11-28T10:00:00Z" }],
      rests: [],
      star_balances: { c1: 50 },
      history_proposals: [],
      time_backfill_requests: [
        {
          id: "bf-1",
          child_id: "c1",
          activity_type: "tablet",
          activity_label: "平板",
          device_id: "dev-pad",
          duration_seconds: 1200,
          stars_per_unit: 5,
          unit_minutes: 15,
          inventory_seconds_used: 0,
          stars_charged: 0,
          reason: "我的世界",
          status: "pending",
          created_at: "2026-11-28T10:00:00Z",
          reviewed_at: null,
        },
      ],
    } as unknown as Dashboard;

    expect(pendingReviewCount(dash)).toBe(1);
    expect(
      ledgerDescription(dash, {
        id: "l1",
        child_id: "c1",
        amount: -7,
        source_type: "timer_spend",
        source_id: "tm-1",
        created_at: "2026-11-28T10:00:00Z",
        posting_seq: 1,
        balance_before: 57,
        balance_after: 50,
      }),
    ).toBe("平板计时 · 20 分钟");
    expect(
      ledgerDescription(dash, {
        id: "l2",
        child_id: "c1",
        amount: -7,
        source_type: "time_backfill",
        source_id: "bf-1",
        created_at: "2026-11-28T10:00:00Z",
        posting_seq: 2,
        balance_before: 50,
        balance_after: 43,
      }),
    ).toBe("平板补记 · 20 分钟");

    expect(isJournaledMutation("play_timer_start")).toBe(true);
    expect(isJournaledMutation("play_timer_finish_batch")).toBe(true);
    expect(isJournaledMutation("time_backfill_submit")).toBe(true);
    expect(isJournaledMutation("time_backfill_review")).toBe(true);
  });

  it("computes zero-waste rounding surplus, device rate resolution, and max selectable auto-exchange seconds", () => {
    const switchRate = DEFAULT_PLAY_RATES.find((r) => r.activity_type === "switch")!; // 10★ / 60m = 1★ / 6m
    // Requesting 15m (900s) with 0 inventory costs 3★, grants 18m (1080s), leaves 3m (180s) in wallet
    const fair = calculatePlayCharge(900, 0, switchRate, 52);
    expect(fair.starsCost).toBe(3);
    expect(fair.grantSeconds).toBe(1080);
    expect(fair.surplusSeconds).toBe(180);
    expect(fair.resultingInventorySeconds).toBe(180);
    expect(fair.affordable).toBe(true);
    expect(formatAutoExchangeSummary(fair)).toBe("不足自动扣 3 ★ 兑 18:00，余额剩 3:00");

    // 20m (1200s) on TV (6★/45m) => ceil(1200*6/2700)=3★, grant=floor(3*2700/6)=1350s (22:30), surplus=150s (2:30)
    const tvRate = DEFAULT_PLAY_RATES.find((r) => r.activity_type === "tv")!;
    const tvFair = calculatePlayCharge(1200, 0, tvRate, 20);
    expect(tvFair.starsCost).toBe(3);
    expect(tvFair.grantSeconds).toBe(1350);
    expect(tvFair.surplusSeconds).toBe(150);
    expect(formatAutoExchangeSummary(tvFair)).toBe("不足自动扣 3 ★ 兑 22:30，余额剩 2:30");

    // Reward fallback rate with exact seconds
    const resolvedCustom = resolveDeviceExchangeRate(
      {
        devices: [{ id: "d-custom", name: "投影仪", active: true }],
        play_agreement_rates: [],
        rewards: [{ id: "rw-1", child_id: null, name: "投影", cost: 4, icon: "gift", active: true, kind: "device_time", device_id: "d-custom", duration_seconds: 1500 }],
      } as unknown as Dashboard,
      "d-custom",
      "c1",
    );
    expect(resolvedCustom).toMatchObject({ stars_per_unit: 4, unit_seconds: 1500 });
    expect(maxAutoExchangeSeconds(300, 4, resolvedCustom, 10800)).toBe(1800);
  });
});
