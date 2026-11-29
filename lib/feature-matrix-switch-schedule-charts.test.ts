import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tvStartReason, walletStartReason } from "./child-action-reasons";
import {
  deviceScheduleReason,
  deviceScheduleWindowRemainingSeconds,
  formatDeviceAllowedSchedule,
  formatScheduleDays,
  formatScheduleWindows,
  formatTvAllowedSchedule,
} from "./device-schedule";
import {
  switchOperationResultDiagnosis,
  switchSessionStateLabel,
  switchSnapshotNotice,
} from "./switch-status";
import { APP_GITHUB_URL, APP_VERSION } from "./version";

describe("feature matrix: Switch Chinese status, false-rest guard, schedules, charts & footer GitHub link", () => {
  it("maps every Switch session_state, operation receipt & snapshot notice to Simplified Chinese without raw exhausted", () => {
    for (const [state, expected] of [
      ["none", "待机（无活动会话）"],
      ["sleeping", "休眠中"],
      ["playing", "游玩中"],
      ["paused", "已暂停 / 休眠中"],
      ["exhausted", "本次时长已用完"],
      ["ended", "已结束"],
      ["unknown", "状态待确认"],
    ] as const) {
      const label = switchSessionStateLabel(state);
      expect(label).toBe(expected);
      expect(label).not.toMatch(/[a-z]{4,}/i);
    }
    expect(switchSessionStateLabel(null)).toBe("未上报");

    expect(switchOperationResultDiagnosis({ phase: "rejected", reason: "busy" })).toContain("繁忙");
    expect(switchOperationResultDiagnosis({ phase: "rejected", reason: "clock_untrusted" })).toContain("时钟");
    expect(switchOperationResultDiagnosis({ cancelled_by: "parent", reason: "parent_closed_exhausted" })).toContain("免扣星");
    expect(switchSnapshotNotice({ online: true, reason: "enforcement_failed" })).toContain("家长控制校验失败");
    expect(switchSnapshotNotice({ online: true, sessionState: "exhausted", hasActiveSession: false })).toContain("自动发送结束指令");

    const parentSwitchSrc = readFileSync(join(process.cwd(), "app/parent-switch-status.tsx"), "utf8");
    expect(parentSwitchSrc).toContain("switchSessionStateLabel");
    expect(parentSwitchSrc).toContain("switchOperationResultDiagnosis");
    expect(parentSwitchSrc).toContain("switchSnapshotNotice");
  });

  it("verifies db/063 cooldown guard, db/064 exhausted stop/recovery, and RPC businessErrors mapping", () => {
    const sql063 = readFileSync(join(process.cwd(), "db/063_switch_cooldown_guard.sql"), "utf8");
    expect(sql063).toContain("granted_seconds > 0");
    expect(sql063).toContain("'rejected'");
    expect(sql063).toContain("'cancelled_unsent'");

    const sql064 = readFileSync(join(process.cwd(), "db/064_switch_exhausted_stop_and_recovery.sql"), "utf8");
    expect(sql064).toContain("switch_resolve_session");
    expect(sql064).toContain("parent_switch_close");
    expect(sql064).toContain("switch_update_status");
    expect(sql064).toContain("switch_claim_operation_for");
    expect(sql064).toContain("switch_assert_command_ready");

    const rpcSrc = readFileSync(join(process.cwd(), "app/api/rpc/[name]/route.ts"), "utf8");
    for (const errCode of [
      "device_outside_allowed_time",
      "device_time_exceeds_window",
      "switch_selection_required",
      "switch_schedule_unsupported",
      "switch_native_unverified",
      "invalid_device_schedule",
    ]) {
      expect(rpcSrc).toContain(errCode);
    }
  });

  it("formats Switch and TV allowed schedules in Simplified Chinese and keeps schedule distinct from cooldown", () => {
    expect(formatScheduleDays([1, 2, 3, 4, 5])).toBe("周一至周五");
    expect(formatScheduleDays([6, 7])).toBe("周六、周日");
    expect(formatScheduleDays([1, 2, 3, 4, 5, 6, 7])).toBe("每天");

    const switchSched = formatDeviceAllowedSchedule({
      active: true,
      schedule_enabled: true,
      schedules: [
        { days: [6, 7], start: "09:00", end: "19:50", enabled: true },
        { days: [5], start: "18:00", end: "19:40", enabled: true },
      ],
    });
    expect(switchSched.state).toBe("active");
    expect(switchSched.windows.map((w) => w.text)).toEqual(["周五 18:00-19:40", "周六、周日 09:00-19:50"]);

    const tvSched = formatTvAllowedSchedule({
      config: {
        manual_block: false,
        schedules: [{ days: [1, 2, 3, 4, 5], start: "18:00", end: "20:00", enabled: true }],
      },
    });
    expect(tvSched.state).toBe("active");
    expect(tvSched.text).toContain("周一至周五 18:00-20:00");

    // Sunday 14:00 Asia/Shanghai (UTC 06:00) inside 09:00-19:50
    const sundayAllowed = Date.parse("2026-11-29T06:00:00Z");
    const sundayDevice = {
      schedule_enabled: true,
      schedules: [{ days: [6, 7], start: "09:00", end: "19:50", enabled: true }],
    };
    expect(deviceScheduleReason(sundayDevice, "Asia/Shanghai", sundayAllowed)).toBe("");
    expect(deviceScheduleWindowRemainingSeconds(sundayDevice, "Asia/Shanghai", sundayAllowed)).toBe(5 * 3600 + 50 * 60);

    // Outside allowed schedule vs cooldown must remain distinct messages
    const mondayMorning = Date.parse("2026-11-30T02:00:00Z");
    expect(deviceScheduleReason(sundayDevice, "Asia/Shanghai", mondayMorning)).toContain("不在允许使用的时段内");
    expect(walletStartReason({ active: true, available: 600, hasLive: false, cooldown: 300, selected: 300 })).toContain("休息时间");
    expect(tvStartReason({ available: 600, fresh: true, manualBlock: false, cooldown: false, windowOpen: false, seconds: 600 })).toContain("观看时间");
    expect(formatScheduleWindows([{ days: [7], start: "22:00", end: "07:00", enabled: true }])[0].timeText).toBe("22:00-次日07:00");
  });

  it("enforces v1.7.10 release metadata, chart no-overlay contract, and footer GitHub link", () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as { version: string };
    expect(pkg.version).toBe("1.8.0");
    expect(APP_VERSION).toBe("1.8.0");
    expect(APP_GITHUB_URL).toBe("https://github.com/koxircom/growth-island");

    for (const file of ["app/earned-stars-trend.tsx", "app/balance-stars-trend.tsx", "app/globals.css", "app/theme-minecraft.css"]) {
      expect(readFileSync(join(process.cwd(), file), "utf8")).not.toContain("earned-tooltip");
    }
    const pageSrc = readFileSync(join(process.cwd(), "app/page.tsx"), "utf8");
    expect(pageSrc).toContain("href={APP_GITHUB_URL}");
    expect(pageSrc).toContain("v{APP_VERSION}");
  });
});
