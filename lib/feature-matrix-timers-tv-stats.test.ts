import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { statisticsView } from "../app/growth-statistics";
import { balanceDayRedemptions, balanceStarDays, currentAltitudeInfo } from "./balance-trend";
import { csvCell } from "./csv";
import { effectiveEarnedStarBreakdown, personalBestInWindow, weeklySelfComparison } from "./earned-stars";
import { focusDurationSeconds } from "./focus-duration";
import { growthLedgerRows } from "./growth-ledger-view";
import { elapsed, gameSecondsRemaining, type Child, type Dashboard, type DeviceUsage, type Timer } from "./model";
import {
  buildAndroidTimerIntentUrl,
  buildIosShortcutTimerUrl,
  buildNativeTimerLink,
  detectTimerDevice,
  requestScreenWakeLock,
} from "./native-timer";
import {
  calculatePlayCharge,
  DEFAULT_PLAY_RATES,
  describePlaySelectionSpeech,
  formatPlayRate,
  playDurationSeconds,
  previewChildPlayCharge,
  resolvedPlayRates,
  timerActivityTitle,
} from "./play-agreement";
import { controlHomeAccess } from "./server/home-access";
import {
  usageChoices,
  usageCooldownRemaining,
  usageExtensionChoices,
  usageExtensionsLeft,
  usageRemaining,
} from "./time-wallet";

const tempDirs: string[] = [];
const mockServers: Server[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(mockServers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))));
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function startUnixBridge(handler: (url: string) => { code: number; body: string }): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "island-ha-matrix-"));
  tempDirs.push(dir);
  const socketPath = join(dir, "bridge.sock");
  const server = createServer((req, res) => {
    const out = handler(req.url || "");
    res.writeHead(out.code, { "content-type": "application/json" });
    res.end(out.body);
  });
  mockServers.push(server);
  await new Promise<void>((r) => server.listen(socketPath, r));
  return socketPath;
}

describe("feature matrix: focus timer, play agreement, native timer sync & cross-device alarm ack", () => {
  it("validates focus duration 1..120m, timer elapsed with pause, and per-child game budget", () => {
    expect(focusDurationSeconds("1")).toBe(60);
    expect(focusDurationSeconds("120")).toBe(7200);
    expect(focusDurationSeconds("0")).toBeNull();
    expect(focusDurationSeconds("121")).toBeNull();
    expect(focusDurationSeconds("15.5")).toBeNull();

    const t: Timer = {
      id: "t1",
      child_id: "c1",
      kind: "focus",
      target_seconds: 600,
      started_at: "2026-11-29T10:00:00Z",
      paused_at: "2026-11-29T10:05:00Z",
      paused_seconds: 30,
      ended_at: null,
      actual_seconds: null,
      status: "paused",
    };
    expect(elapsed(t, Date.parse("2026-11-29T10:09:00Z"))).toBe(270);

    const child: Child = { id: "c1", nickname: "老大", avatar: "bear", color: "#4b8977", weekday_minutes: 20, weekend_minutes: 30 };
    const dash = {
      family: { id: "f1", name: "家", timezone: "Asia/Shanghai" },
      timers: [
        { id: "g1", child_id: "c1", kind: "game", started_at: "2026-11-29T02:00:00Z", ended_at: "2026-11-29T02:10:00Z" },
        { id: "g2", child_id: "c2", kind: "game", started_at: "2026-11-29T02:00:00Z", ended_at: "2026-11-29T02:20:00Z" },
      ],
    } as unknown as Dashboard;
    // 2026-11-29 is Sunday -> weekend_minutes = 30m = 1800s; minus 600s = 1200s
    expect(gameSecondsRemaining(dash, child, "2026-11-29")).toBe(1200);
  });

  it("resolves play rates, consumes device inventory first, and calculates ceiling star cost", () => {
    expect(DEFAULT_PLAY_RATES.map((r) => r.activity_type)).toEqual(["tablet", "switch", "tv"]);
    expect(playDurationSeconds("1")).toBe(60);
    expect(playDurationSeconds(180)).toBe(10800);
    expect(playDurationSeconds("0")).toBeNull();
    expect(playDurationSeconds("181")).toBeNull();

    const rates = resolvedPlayRates({
      devices: [
        { id: "dev-pad", name: "平板", active: true },
        { id: "dev-sw", name: "Switch", active: true },
        { id: "dev-tv", name: "电视", active: true },
      ],
      play_agreement_rates: [],
    });
    expect(rates.map((r) => r.device_id)).toEqual(["dev-pad", "dev-sw", "dev-tv"]);
    expect(formatPlayRate(rates[1])).toBe("10 ★ / 60 分钟");

    // 45m requested, 15m inventory -> 30m shortfall at 10★/60m = 5★
    const preview = calculatePlayCharge(2700, 900, rates[1], 12);
    expect(preview).toEqual({
      requestedSeconds: 2700,
      availableInventorySeconds: 900,
      inventoryUsedSeconds: 900,
      shortfallSeconds: 1800,
      starsCost: 5,
      grantSeconds: 1800,
      surplusSeconds: 0,
      resultingInventorySeconds: 0,
      currentStars: 12,
      remainingStars: 7,
      affordable: true,
    });

    const dash = {
      devices: [{ id: "dev-sw", name: "Switch", active: true }],
      device_time_balances: [{ child_id: "c1", device_id: "dev-sw", balance_seconds: 900 }],
      star_balances: { c1: 12 },
    } as unknown as Dashboard;
    expect(previewChildPlayCharge(dash, "c1", 2700, rates[1]).starsCost).toBe(5);
    expect(describePlaySelectionSpeech({ kind: "game", minutes: 45, activityLabel: "Switch", previews: [{ nickname: "星星", preview }] })).toContain("先用库存 15 分钟");
    expect(timerActivityTitle({ kind: "focus" })).toBe("专注训练");
    expect(timerActivityTitle({ kind: "game", activity_type: "switch" })).toBe("Switch约定");
  });

  it("builds Android/iOS native timer links, wakeLock release guard, and verifies alarm-ack API + SQL contract", async () => {
    expect(detectTimerDevice("Mozilla/5.0 (Linux; Android 14)", 0)).toBe("android");
    expect(detectTimerDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)", 5)).toBe("ios");
    expect(detectTimerDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X)", 5)).toBe("ios");
    expect(detectTimerDevice("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 0)).toBe("desktop");

    expect(buildAndroidTimerIntentUrl(900, "专注")).toContain("android.intent.action.SET_TIMER");
    expect(buildIosShortcutTimerUrl(61)).toContain("text=2");
    expect(buildNativeTimerLink("desktop", 300, "电视").url).toBeNull();

    const releaseSpy = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", {
      wakeLock: { request: vi.fn().mockResolvedValue({ release: releaseSpy }) },
    });
    const release = await requestScreenWakeLock();
    expect(release).not.toBeNull();
    release?.();
    release?.();
    expect(releaseSpy).toHaveBeenCalledTimes(1);

    const ackRoute = readFileSync(join(process.cwd(), "app/api/timer-alarm-ack/route.ts"), "utf8");
    expect(ackRoute).toContain("public.ack_countdown_alarm");
    expect(ackRoute).toContain("device_usage");
    const ackSql = readFileSync(join(process.cwd(), "db/061_timer_alarm_ack.sql"), "utf8");
    expect(ackSql).toContain("alarm_acked_at");
  });
});

describe("feature matrix: TV Home Access / DLNA / firewall / time-wallet & statistics / charts / CSV", () => {
  it("parses TV Home Access network, dlna, dlna_service, tv_firewall, and tv_firewall_mode cleanly", async () => {
    if (process.platform === "win32") {
      // Named pipes on Windows require \\.\pipe\..., while controlHomeAccess restricts socketPath to Unix '/' paths.
      expect(await controlHomeAccess("status", "C:\\invalid.sock")).toEqual({ network: "unknown", dlna: "unknown" });
    } else {
      const sock = await startUnixBridge((url) => ({
        code: 200,
        body: JSON.stringify({
          network: url === "/parent-open" ? "open" : "blocked",
          dlna: "open",
          dlna_service: "open",
          tv_firewall: url === "/parent-open" ? "open" : "blocked",
          tv_firewall_mode: url === "/parent-open" ? "parent_open" : "blocked",
        }),
      }));
      expect(await controlHomeAccess("parent-open", sock)).toEqual({
        network: "open",
        dlna: "open",
        dlna_service: "open",
        tv_firewall: "open",
        tv_firewall_mode: "parent_open",
      });
    }

    const now = Date.parse("2026-11-29T10:00:00Z");
    const running: DeviceUsage = {
      id: "u1",
      child_id: "c1",
      device_id: "tv",
      device_name: "电视",
      reserved_seconds: 1800,
      started_at: "2026-11-29T09:50:00Z",
      deadline_at: "2026-11-29T10:20:00Z",
      ended_at: null,
      actual_seconds: null,
      status: "running",
      max_extensions: 2,
      extension_count: 1,
    };
    expect(usageRemaining(running, now)).toBe(1200);
    expect(usageChoices(1500)).toEqual([60, 300, 600, 900, 1500]);
    expect(usageExtensionChoices(3600, 9000)).toEqual([60, 300, 600, 900, 1800]);
    expect(usageExtensionsLeft(running)).toBe(1);

    const endedSibling: DeviceUsage = {
      ...running,
      id: "u2",
      child_id: "c2",
      status: "completed",
      ended_at: "2026-11-29T09:58:00Z",
      cooldown_seconds: 900,
    };
    expect(usageCooldownRemaining([endedSibling], "c1", "tv", now)).toBe(0);
    expect(usageCooldownRemaining([endedSibling], "c2", "tv", now)).toBe(780);
  });

  it("computes statisticsView, earned/balance trends, ledger hiding, and CSV formula sanitization", () => {
    const stats = statisticsView({
      timezone: "Asia/Shanghai",
      period: "week",
      start: "2026-11-23",
      end: "2026-11-30",
      as_of: "2026-11-29T08:00:00Z",
      buckets: [
        { date: "2026-11-29", child_id: "c1", category: "focus", seconds: 1200, count: 1 },
        { date: "2026-11-29", child_id: "c1", category: "tv_confirmed:pending", seconds: 600, count: 1 },
      ],
      stars: [
        { date: "2026-11-29", child_id: "c1", source_type: "checkin", amount: 4, count: 2 },
        { date: "2026-11-29", child_id: "c1", source_type: "custom_badge", amount: 10, count: 1 },
        { date: "2026-11-29", child_id: "c1", source_type: "star_fishing", amount: 3, count: 1 },
        { date: "2026-11-29", child_id: "c1", source_type: "world_character", amount: -7, count: 1 },
      ],
      redemptions: [],
      balances: [{ child_id: "c1", balance: 76 }],
      notes: [],
    });
    expect(stats.income).toBe(17);
    expect(stats.spent).toBe(7);
    expect(stats.pending).toBe(1);
    expect(stats.balance).toBe(76);
    expect(stats.chart).toHaveLength(7);

    const dash = {
      family: { id: "f1", name: "家", timezone: "Asia/Shanghai" },
      ledger_read_scope: { kind: "parent", child_id: null, channel_id: "p" },
      children: [{ id: "c1", nickname: "星星" }],
      habits: [{ id: "h1", name: "练琴" }],
      checkins: [{ id: "chk1", child_id: "c1", habit_id: "h1", day: "2026-11-29", status: "approved" }],
      rewards: [{ id: "rw1", name: "拼图" }],
      redemptions: [{ id: "red1", child_id: "c1", reward_id: "rw1", reward_name: "拼图", kind: "activity", status: "approved", cost: 10, created_at: "2026-11-29T04:00:00Z" }],
      custom_badges: [],
      manual_star_grants: [],
      star_adjustments: [],
      star_balances: { c1: 76 },
      star_ledger: [
        { id: "l1", child_id: "c1", amount: 86, source_type: "checkin", source_id: "chk1", created_at: "2026-11-29T02:00:00Z", posting_seq: 1, balance_before: 0, balance_after: 86 },
        { id: "l2", child_id: "c1", amount: -10, source_type: "redemption", source_id: "red1", created_at: "2026-11-29T04:00:00Z", posting_seq: 2, balance_before: 86, balance_after: 76 },
      ],
    } as unknown as Dashboard;

    const breakdown = effectiveEarnedStarBreakdown(dash, "c1", "2026-11-29", 7);
    expect(breakdown.at(-1)?.amount).toBe(86);
    expect(personalBestInWindow(breakdown)).toEqual({ day: "2026-11-29", amount: 86 });
    expect(weeklySelfComparison(dash, "c1", "2026-11-29").recent7).toBe(86);

    const balTrend = balanceStarDays(dash, "c1", "2026-11-29", 7);
    expect(balTrend.reason).toBe("");
    expect(balTrend.points.at(-1)?.balance).toBe(76);
    expect(balanceDayRedemptions(dash, "c1", "2026-11-29", 7).get("2026-11-29")?.length).toBe(1);
    expect(currentAltitudeInfo(76)).toEqual({ currentMilestone: 60, nextMilestone: 80, gapToNext: 4 });

    const hiddenCheckinPair = growthLedgerRows([
      { id: "a", child_id: "c1", amount: 2, source_type: "checkin", source_id: "c-pair", created_at: "2026-11-29T01:00:00Z", posting_seq: 1, balance_before: 0, balance_after: 2 },
      { id: "b", child_id: "c1", amount: -2, source_type: "undo", source_id: "c-pair", created_at: "2026-11-29T01:01:00Z", posting_seq: 2, balance_before: 2, balance_after: 0 },
      { id: "c", child_id: "c1", amount: 5, source_type: "custom_badge", source_id: "cb-1", created_at: "2026-11-29T02:00:00Z", posting_seq: 3, balance_before: 0, balance_after: 5 },
    ]);
    expect(hiddenCheckinPair.map((r) => r.id)).toEqual(["c"]);

    expect(csvCell("=CMD()")).toBe(`"'=CMD()"`);
    expect(csvCell("  +1+1")).toBe(`"'  +1+1"`);
    expect(csvCell('a"b')).toBe('"a""b"');
  });
});
