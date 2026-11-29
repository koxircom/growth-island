import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Child, Dashboard } from "../lib/model";
import { APP_GITHUB_URL, APP_VERSION } from "../lib/version";

vi.mock("./rule-speaker", () => ({
  RuleSpeaker: () => null,
}));

import { BalanceStarsTrend } from "./balance-stars-trend";
import { EarnedStarsTrend } from "./earned-stars-trend";

const child: Child = {
  id: "child-a",
  nickname: "小豆子",
  avatar: "bear",
  color: "#377b67",
  weekday_minutes: 0,
  weekend_minutes: 60,
};

const dashboardFixture = {
  family: { id: "fam-1", name: "测试家庭", timezone: "Asia/Shanghai" },
  children: [child],
  habits: [{ id: "h1", title: "按时刷牙", category: "routine", audience: "child", active: true }],
  checkins: [],
  timers: [],
  rewards: [{ id: "r1", name: "周末游戏", kind: "device_time" }],
  redemptions: [
    {
      id: "red-1",
      child_id: "child-a",
      reward_id: "r1",
      reward_name: "周末游戏",
      kind: "device_time",
      status: "approved",
      created_at: "2026-11-28T04:00:00Z",
    },
  ],
  rests: [],
  star_balances: { "child-a": 18 },
  star_adjustments: [],
  star_ledger: [
    {
      id: "l1",
      child_id: "child-a",
      amount: 15,
      source_type: "manual_bonus",
      source_id: "",
      created_at: "2026-11-20T02:00:00Z",
    },
    {
      id: "l2",
      child_id: "child-a",
      amount: 6,
      source_type: "checkin",
      source_id: "c1",
      created_at: "2026-11-28T01:00:00Z",
    },
    {
      id: "l3",
      child_id: "child-a",
      amount: -3,
      source_type: "redemption",
      source_id: "red-1",
      created_at: "2026-11-28T04:00:00Z",
    },
  ],
} as unknown as Dashboard;

describe("charts without floating tooltip & clickable footer GitHub version link", () => {
  it("renders EarnedStarsTrend without .earned-tooltip while keeping interactive bars and .earned-status-card", () => {
    const html = renderToStaticMarkup(
      <EarnedStarsTrend data={dashboardFixture} child={child} today="2026-11-28" days={7} />,
    );
    expect(html).not.toContain("earned-tooltip");
    expect(html).toContain('class="earned-status-card"');
    expect(html).toContain("2026-11-28 · 获得 6 星");
    expect(html).toContain("悬停或轻触柱子看明细");
    expect(html).toContain('class="earned-bar-group"');
    expect(html).toContain('role="button"');
    expect(html).toContain('aria-pressed="false"');

    const src = readFileSync("app/earned-stars-trend.tsx", "utf8");
    expect(src).not.toContain("earned-tooltip");
    expect(src).toContain("setHoveredIndex");
    expect(src).toContain("setPinnedIndex");
  });

  it("renders BalanceStarsTrend without .earned-tooltip while keeping interactive points and .earned-status-card", () => {
    const html = renderToStaticMarkup(
      <BalanceStarsTrend data={dashboardFixture} child={child} today="2026-11-28" days={7} />,
    );
    expect(html).not.toContain("earned-tooltip");
    expect(html).toContain('class="earned-status-card"');
    expect(html).toContain("2026-11-28 · 当前余额 18 星");
    expect(html).toContain("当日流入 +6 星 · 流出 -3 星");
    expect(html).toContain("开心兑换【周末游戏】");
    expect(html).toContain('class="earned-bar-group"');
    expect(html).toContain('role="button"');

    const src = readFileSync("app/balance-stars-trend.tsx", "utf8");
    expect(src).not.toContain("earned-tooltip");
    expect(src).toContain("setHoveredIndex");
    expect(src).toContain("setPinnedIndex");
  });

  it("removes .earned-tooltip CSS rules and adds footer version link styles in both Classic and Minecraft CSS", () => {
    const globalsCss = readFileSync("app/globals.css", "utf8");
    const mcCss = readFileSync("app/theme-minecraft.css", "utf8");

    expect(globalsCss).not.toContain(".earned-tooltip");
    expect(mcCss).not.toContain(".earned-tooltip");
    expect(globalsCss).toContain(".footer-version-link");
    expect(globalsCss).toContain(".footer > a");
    expect(globalsCss).toContain(".footer-version-link:hover");
    expect(mcCss).toContain('html[data-theme="minecraft"] .footer-version-link');
    expect(mcCss).toContain('html[data-theme="minecraft"] .footer-version-link:hover');

    for (const cls of [
      ".wallet-schedule-summary",
      ".wallet-schedule-label",
      ".schedule-window-list",
      ".schedule-window-chip",
      ".schedule-window-sep",
      ".reward-schedule-banner",
      ".reward-schedule-row",
      ".reward-schedule-device",
    ]) {
      expect(globalsCss).toContain(cls);
      if (cls !== ".schedule-window-list" && cls !== ".reward-schedule-row") {
        expect(mcCss).toContain(`html[data-theme="minecraft"] ${cls}`);
      }
    }
  });

  it("exports APP_GITHUB_URL and renders footer version as an accessible external GitHub link", () => {
    expect(APP_GITHUB_URL).toBe("https://github.com/koxircom/growth-island");
    expect(APP_VERSION).toBe("1.8.0");

    const pageSrc = readFileSync("app/page.tsx", "utf8");
    expect(pageSrc).toContain('import { APP_GITHUB_URL, APP_VERSION } from "@/lib/version";');
    expect(pageSrc).toContain('className="footer-version footer-version-link"');
    expect(pageSrc).toContain("href={APP_GITHUB_URL}");
    expect(pageSrc).toContain('target="_blank"');
    expect(pageSrc).toContain('rel="noopener noreferrer"');
    expect(pageSrc).toContain('title="在 GitHub 打开成长小岛项目"');
    expect(pageSrc).toContain("v{APP_VERSION}");
    expect(pageSrc).not.toContain('<span className="footer-version">');
  });
});
