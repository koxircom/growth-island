import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SwitchWallet } from "../app/switch-wallet";
import { ParentSwitchStatus } from "../app/parent-switch-status";
import type { Child, Dashboard } from "../lib/model";

const CHILD_A = { id: "child-a", nickname: "星星" } as Child;
const CHILD_B = { id: "child-b", nickname: "月亮" } as Child;

function makeDashboard(switchSessions: unknown[]) {
  return {
    family: { id: "fam-1", name: "测试家庭", timezone: "Asia/Shanghai" },
    children: [CHILD_A, CHILD_B],
    devices: [
      {
        id: "dev-switch",
        name: "Switch",
        active: true,
        schedule_enabled: true,
        schedules: [{ days: [6, 7], start: "09:00", end: "19:50", enabled: true }],
      },
    ],
    device_time_balances: [
      { child_id: "child-a", device_id: "dev-switch", balance_seconds: 3600 },
      { child_id: "child-b", device_id: "dev-switch", balance_seconds: 1800 },
    ],
    redemptions: [],
    switch_settings: { enabled: true, device_id: "dev-switch", binding_id: "switch-1" },
    switch_consoles: [
      { binding_id: "switch-1", device_id: "dev-switch", label: "Switch 1", enabled: true, online: true },
      { binding_id: "switch-2", device_id: "dev-switch", label: "Switch 2", enabled: true, online: false },
    ],
    switch_sessions: switchSessions,
  } as unknown as Dashboard;
}

describe("Concurrent Switch 1 / Switch 2 switching and concise copy", () => {
  it("keeps Switch 2 selectable even when Switch 1 has an active session for the same child", () => {
    const data = makeDashboard([
      {
        id: "sess-1",
        child_id: "child-a",
        device_id: "dev-switch",
        binding_id: "switch-1",
        state: "active",
        granted_seconds: 900,
        consumed_seconds: 120,
        parent_free: false,
        pending: false,
        remote: { session_id: "sess-1", session_state: "playing", granted_seconds: 900, remaining_seconds: 780 },
      },
    ]);
    const html = renderToStaticMarkup(<SwitchWallet data={data} child={CHILD_A} busy={false} mutate={async () => null} />);
    expect(html).toContain('aria-label="星星选择Switch主机"');
    expect(html).toContain("Switch 1");
    expect(html).toContain("Switch 2");
    expect(html).toContain("13:00");
    expect(html).toContain("离线");
  });

  it("supports simultaneous active sessions on Switch 1 and Switch 2 without hiding either console", () => {
    const data = makeDashboard([
      {
        id: "sess-1",
        child_id: "child-a",
        device_id: "dev-switch",
        binding_id: "switch-1",
        state: "active",
        granted_seconds: 900,
        consumed_seconds: 60,
        parent_free: false,
        pending: false,
        remote: { session_id: "sess-1", session_state: "playing", granted_seconds: 900, remaining_seconds: 840 },
      },
      {
        id: "sess-2",
        child_id: "child-b",
        device_id: "dev-switch",
        binding_id: "switch-2",
        state: "pending",
        granted_seconds: 0,
        consumed_seconds: 0,
        parent_free: false,
        pending: true,
      },
    ]);
    const htmlA = renderToStaticMarkup(<SwitchWallet data={data} child={CHILD_A} busy={false} mutate={async () => null} />);
    expect(htmlA).toContain("Switch 1");
    expect(htmlA).toContain("Switch 2");
    expect(htmlA).toContain("14:00");
    expect(htmlA).toContain("发送中");

    const parentHtml = renderToStaticMarkup(
      <ParentSwitchStatus token={"a".repeat(64)} timezone="Asia/Shanghai" dashboard={data} />,
    );
    expect(parentHtml).toContain("Switch 1");
    expect(parentHtml).toContain("Switch 2");
    expect(parentHtml).toContain("星星中");
    expect(parentHtml).toContain("月亮中");
  });

  it("removes verbose legacy Switch instructions from wallet and parent panels", () => {
    const walletSrc = readFileSync("app/switch-wallet.tsx", "utf8");
    const parentSrc = readFileSync("app/parent-switch-status.tsx", "utf8");
    expect(walletSrc).not.toContain("lockedBindingId");
    expect(walletSrc).not.toContain("主机已回报当前状态；剩余时间以主机回执为准。");
    expect(parentSrc).not.toContain("旧协议缺少订单编号");
    expect(parentSrc).not.toContain("（小岛余额，不是主机余额）");
  });

  it("allows direct star auto-exchange when Switch wallet balance is zero and renders Simplified Chinese fault diagnostics", () => {
    const zeroBalanceData = {
      ...makeDashboard([]),
      star_balances: { "child-a": 52 },
      device_time_balances: [{ child_id: "child-a", device_id: "dev-switch", balance_seconds: 0 }],
    } as unknown as Dashboard;
    const htmlZero = renderToStaticMarkup(<SwitchWallet data={zeroBalanceData} child={CHILD_A} busy={false} mutate={async () => null} />);
    expect(htmlZero).not.toContain("暂无可用时间");
    expect(htmlZero).toContain("不足自动扣");
    expect(htmlZero).toContain("15:00");

    const faultData = {
      ...makeDashboard([
        {
          id: "sess-fault",
          child_id: "child-a",
          device_id: "dev-switch",
          binding_id: "switch-1",
          state: "active",
          granted_seconds: 900,
          consumed_seconds: 900,
          parent_free: false,
          pending: true,
          last_result: { phase: "unknown", reason: "enforcement_failed" },
        },
      ]),
      switch_consoles: [
        {
          binding_id: "switch-1",
          device_id: "dev-switch",
          label: "Switch 1",
          enabled: true,
          online: true,
          status: {
            checked_at: new Date().toISOString(),
            snapshot: {
              session_id: "sess-fault",
              session_state: "unknown",
              granted_seconds: 4500,
              remaining_seconds: 3600,
              native_verified: false,
              native_temporary_override: true,
              reason: "unknown",
            },
          },
        },
      ],
    } as unknown as Dashboard;
    const faultHtml = renderToStaticMarkup(<SwitchWallet data={faultData} child={CHILD_A} busy={false} mutate={async () => null} />);
    expect(faultHtml).toContain("取消等待并退回");
    expect(faultHtml).toContain("2 分钟内没连上会自动退回时间");
    expect(faultHtml).not.toContain("enforcement_failed");
    expect(faultHtml).not.toContain("今日临时解除限制");
    expect(faultHtml).not.toContain("底层家长控制");
    expect(faultHtml).not.toContain("上次同步剩余");
    expect(faultHtml).not.toContain("unknown");
  });
});
