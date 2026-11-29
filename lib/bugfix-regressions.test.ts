import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { publishChildScopeChange, publishLedgerInvalidation } from "./ledger-invalidation";
import { formatTimezoneLabel, safeError } from "./model";
import { APP_VERSION } from "./version";
import { switchOperationResultDiagnosis, switchSnapshotNotice } from "./switch-status";
import { tvStartReason, walletStartReason } from "./child-action-reasons";

describe("growth island bugfix-v1 regressions", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("maps proxy HTML JSON SyntaxError messages cleanly to Chinese service_unavailable text", () => {
    expect(safeError(new SyntaxError("Unexpected token '<', \"<html>\" is not valid JSON"))).toBe(
      "家庭服务器暂时无法连接，请稍后重试。",
    );
  });

  it("publishes ledger invalidations when crypto.randomUUID is unavailable (LAN HTTP)", () => {
    const posted: unknown[] = [];
    class Channel {
      postMessage(v: unknown) { posted.push(v); }
      addEventListener() {}
      removeEventListener() {}
      close() {}
    }
    vi.stubGlobal("BroadcastChannel", Channel);
    vi.stubGlobal("crypto", {
      getRandomValues: (arr: Uint8Array) => {
        for (let i = 0; i < arr.length; i++) arr[i] = (i + 1) & 0xff;
        return arr;
      },
    });
    expect(() => publishLedgerInvalidation("a".repeat(64))).not.toThrow();
    expect(() => publishChildScopeChange()).not.toThrow();
    expect(posted).toHaveLength(2);
  });

  it("ensures client components do not call bare crypto.randomUUID and /api/time accepts childViewer", () => {
    const clientFiles = [
      "app/peer-penalties.tsx",
      "app/sortable-habit-list.tsx",
      "app/penalty-rule-settings.tsx",
      "app/parent-tv-settings.tsx",
      "lib/ledger-invalidation.ts",
    ];
    for (const file of clientFiles) {
      expect(readFileSync(file, "utf8")).not.toContain("crypto.randomUUID");
    }
    const timeRoute = readFileSync("app/api/time/route.ts", "utf8");
    expect(timeRoute).toContain("childViewer");
    expect(timeRoute).not.toContain("sessionUser");
  });
});


describe("growth island v1.0.5 patrol regressions", () => {
  it("keeps APP_VERSION synced with package.json and renders it in footer", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
    expect(APP_VERSION).toBe(pkg.version);
    expect(APP_VERSION).toBe("1.8.0");
    expect(readFileSync("app/page.tsx", "utf8")).toContain("v{APP_VERSION}");
  });

  it("formats common IANA timezones into friendly Chinese labels with fallback", () => {
    expect(formatTimezoneLabel("Asia/Shanghai")).toBe("北京时间");
    expect(formatTimezoneLabel("America/New_York")).toBe("纽约时间");
    expect(formatTimezoneLabel("UTC")).toBe("UTC");
  });

  it("avoids duplicate 说明 in peer penalties heading speaker label", () => {
    const src = readFileSync("app/peer-penalties.tsx", "utf8");
    expect(src).not.toContain('惩罚页说明');
    expect(src).not.toContain('守护约定页说明');
    expect(src).toContain("'惩罚页'");
    expect(src).toContain("'守护约定页'");
  });

  it("guards <dialog>.showModal() against already-open InvalidStateError across all dialog components", () => {
    const dialogFiles = [
      "app/page.tsx",
      "app/child-access-controls.tsx",
      "app/history-proposals.tsx",
      "app/penalty-rule-settings.tsx",
      "app/habit-rule-dialog.tsx",
      "app/child-password-dialog.tsx",
    ];
    for (const file of dialogFiles) {
      const src = readFileSync(file, "utf8");
      expect(src).not.toContain("?.showModal()");
      expect(src).toContain(".open");
    }
  });

  it("bumps APP_VERSION and keeps RewardArt island-safe without ThemeProvider", () => {
    expect(APP_VERSION).toBe("1.8.0");
    const artSrc = readFileSync("app/reward-art.tsx", "utf8");
    expect(artSrc).toContain('0 0 220 130');
    expect(artSrc).toContain('theme === "minecraft"');
  });

  it("moves world entry button to topbar, keeps 3 visible play rates, and keeps dual speaker aligned", () => {
    const pageSrc = readFileSync("app/page.tsx", "utf8");
    expect(pageSrc).toContain("topbar-world-btn");
    expect(pageSrc.match(/world-entry-btn/g) || []).toHaveLength(1);
    expect(pageSrc.match(/topbar-world-btn/g) || []).toHaveLength(1);
    const css = readFileSync("app/globals.css", "utf8");
    expect(css).toContain(".timer-mode-switcher .timer-child-switch");
    expect(css).toContain("width: auto");
    expect(css).toContain("grid-template-columns: repeat(3, minmax(0, 1fr))");
  });

  it("keeps mobile habit rows collision-free and maps all star ledger source labels", () => {
    const css = readFileSync("app/globals.css", "utf8");
    expect(css).not.toContain(".task-panel .routine .task-row > .task-text:has(> .habit-title-voice)");
    expect(css).not.toContain(".task-panel .task-row>.task-text:has(>.habit-title-voice){display:contents}");
    const statsSrc = readFileSync("app/growth-statistics.tsx", "utf8");
    expect(statsSrc).toContain("timer_spend:");
    expect(statsSrc).toContain("time_backfill:");
    const bookSrc = readFileSync("app/parent-account-book.tsx", "utf8");
    expect(bookSrc).toContain("star_streak:");
    expect(bookSrc).toContain("star_savings:");
  });

  it("supports Switch schedule config, parent/child extend, and fast receipt polling in v1.5.4", () => {
    const parentSwitchSrc = readFileSync("app/parent-switch-status.tsx", "utf8");
    expect(parentSwitchSrc).toContain("允许玩 Switch 的时段");
    expect(parentSwitchSrc).toContain("保存 Switch 时段设置");
    expect(parentSwitchSrc).toContain("一键追加 Switch");
    expect(parentSwitchSrc).toContain("1500");
    expect(parentSwitchSrc).toContain("!scheduleDirty&&lastSyncedKeyRef.current!==switchDeviceKey");
    expect(parentSwitchSrc).not.toContain("crypto.randomUUID");

    const pageSrc = readFileSync("app/page.tsx", "utf8");
    expect(pageSrc).toContain("play_switch_extend");
    expect(pageSrc).toContain("deviceScheduleReason");
    expect(pageSrc).toContain("hasPendingSwitch ? 1500");

    const migrationSrc = readFileSync("db/057_switch_schedule_support.sql", "utf8");
    expect(migrationSrc).toContain("device_outside_allowed_time");
    expect(migrationSrc).toContain("device_time_exceeds_window");
    expect(migrationSrc).toContain("parent_switch_extend");
    expect(migrationSrc).toContain("play_switch_extend");
    expect(migrationSrc).toContain("switch_claim_operation_for");
    expect(migrationSrc).not.toContain("switch_schedule_unsupported");
    expect(migrationSrc).not.toMatch(/REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.switch_claim_operation_for/i);
  });

  it("keeps Switch wallet CTA visible in occupied/parent_free states and allows closing exhausted parent_free sessions in v1.5.5", () => {
    const switchWalletSrc = readFileSync("app/switch-wallet.tsx", "utf8");
    expect(switchWalletSrc).toContain("switchWalletActionState");
    expect(switchWalletSrc).toContain("parentFreeExhausted");
    expect(switchWalletSrc).not.toMatch(/\{!other&&!parentFree&&!hostWithoutSession&&\(\!live\|\|mine\)&&!view\.pending/);
    expect(switchWalletSrc).not.toMatch(/\{!other&&!parentFree&&!hostWithoutSession&&<>/);

    const migration058 = readFileSync("db/058_switch_parent_free_close_recovery.sql", "utf8");
    expect(migration058).toContain("public.switch_resolve_session");
    expect(migration058).toContain("public.parent_switch_close");
    expect(migration058).toContain("parent_closed_exhausted");
    expect(migration058).toContain("coalesce(s.parent_free,false)");
    expect(migration058).not.toMatch(/REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.switch_resolve_session/i);
  });

  it("upgrades 3D world territory, boundary guards, station icons, fishing, PrismarineJS mobs, and child-v14 voices in v1.6.0", () => {
    const layoutSrc = readFileSync("public/world/world/layout.js", "utf8");
    const indexHtml = readFileSync("public/world/index.html", "utf8");
    expect(layoutSrc).toContain("isInUnlockedBounds");
    expect(layoutSrc).toContain("clampToUnlockedBounds");
    expect(layoutSrc).not.toMatch(/id:\s*"tower"[^}]*icon:\s*"about"/);
    expect(layoutSrc).not.toMatch(/id:\s*"garden"[^}]*icon:\s*"about"/);
    expect(indexHtml).not.toMatch(/data-station="tower"\s+data-icon="about"/);
    expect(indexHtml).not.toMatch(/data-station="garden"\s+data-icon="about"/);

    const playerSrc = readFileSync("public/world/engine/world/player.js", "utf8");
    expect(playerSrc).toContain("isInUnlockedBounds");
    expect(playerSrc).toContain("clampToUnlockedBounds");

    const entities = JSON.parse(
      readFileSync("public/world/vendor/prismarine-entity/entities-subset.json", "utf8"),
    ) as Record<string, unknown>;
    for (const id of [
      "pig", "sheep", "chicken", "turtle", "bee", "fox", "panda",
      "parrot", "dolphin", "snow_golem", "villager", "creeper", "iron_golem",
      "enderman", "ender_dragon",
    ]) {
      expect(Object.hasOwn(entities, id)).toBe(true);
    }

    for (const key of [
      "station_tasks", "station_jar", "station_rewards", "station_tower",
      "station_fishing", "station_mobs", "station_badges", "station_garden",
      "station_studio", "station_home", "boundary_locked", "teleport_go",
      "studio_saved", "fish_star_win", "fish_common", "mob_bought",
    ]) {
      const wav = readFileSync(`public/audio/child-v14/${key}.wav`);
      expect(wav.subarray(0, 4).toString()).toBe("RIFF");
      expect(wav.length).toBeGreaterThanOrEqual(10240);
    }
  });

  it("adds idle auto-fishing, offline next-day catch-up, toggle persistence, and /world rewrite in v1.6.1", () => {
    const migration060 = readFileSync("db/060_world_auto_fishing.sql", "utf8");
    expect(migration060).toContain("auto_fishing_enabled boolean NOT NULL DEFAULT true");
    expect(migration060).toContain("public.world_fishing_set_auto");
    expect(migration060).toContain("public.world_fishing_settle_offline");
    expect(migration060).toContain("auto_fishing_disabled");
    expect(migration060).toContain("空闲自动钓鱼");

    const nextCfg = readFileSync("next.config.ts", "utf8");
    expect(nextCfg).toContain("async redirects()");
    expect(nextCfg).toContain('source: "/world/"');
    expect(nextCfg).toContain('destination: "/world/index.html"');

    const pluginSrc = readFileSync("public/world/world/plugins/growth-island/index.js", "utf8");
    expect(pluginSrc).toMatch(/CLONE_FIRST_DELAY_MS|IDLE_FIRST_DELAY_MS/);
    expect(pluginSrc).toContain("set_auto");
    expect(pluginSrc).toContain("idle_auto");
    expect(pluginSrc).toContain("自动钓鱼");
  });

  it("adds continuous countdown alarm, wake lock, Android SET_TIMER intent, and iPad Shortcuts sync in v1.6.2", () => {
    const audioSrc = readFileSync("lib/countdown-audio.ts", "utf8");
    expect(audioSrc).toContain("startCountdownAlarm");
    expect(audioSrc).toContain("stopCountdownAlarm");
    expect(audioSrc).toContain("playAlarmChimeOnce");

    const nativeSrc = readFileSync("lib/native-timer.ts", "utf8");
    expect(nativeSrc).toContain("android.intent.action.SET_TIMER");
    expect(nativeSrc).toContain("shortcuts://run-shortcut");
    expect(nativeSrc).toContain("requestScreenWakeLock");

    const walletSrc = readFileSync("app/wallet.tsx", "utf8");
    expect(walletSrc).toContain("startCountdownAlarm");
    expect(walletSrc).toContain("requestScreenWakeLock");
    expect(walletSrc).toContain("NativeTimerSync");

    const pageSrc = readFileSync("app/page.tsx", "utf8");
    expect(pageSrc).toContain("NativeTimerSync");
  });

  it("adds autonomous 3D angler clone, pixel fish/rod SVGs, single-line card headers, and 5 rod tiers in v1.6.3", () => {
    const anglerSrc = readFileSync("public/world/world/world-angler.js", "utf8");
    expect(anglerSrc).toContain("createWorldAngler");
    expect(anglerSrc).toContain("triggerReel");
    expect(anglerSrc).toContain("setRodTier");

    const buildSrc = readFileSync("public/world/world/build.js", "utf8");
    expect(buildSrc).toContain("createWorldAngler");
    expect(buildSrc).toContain("world.angler");

    const artSrc = readFileSync("public/world/world/plugins/growth-island/fish-art.js", "utf8");
    for (const id of [
      "sardine", "clownfish", "puffer", "star_shell", "silver_crucian", "amber_lantern",
      "moon_koi", "jade_grouper", "gold_bream", "sapphire_marlin", "star_whale", "dragon_arowana",
      "rod_bamboo", "rod_bronze", "rod_emerald", "rod_amethyst", "rod_dragon",
    ]) {
      expect(artSrc).toContain(id);
    }

    const pluginSrc = readFileSync("public/world/world/plugins/growth-island/index.js", "utf8");
    expect(pluginSrc).toContain("gi-card-head-nowrap");
    expect(pluginSrc).toContain("flex-wrap: nowrap");
    expect(pluginSrc).toContain("fishArtDataUrl");
    expect(pluginSrc).toContain("rodArtDataUrl");
  });

  it("persists alarm dismissal on server and keeps streak pills concise without verbose copy in v1.6.4", () => {
    const mig061 = readFileSync("db/061_timer_alarm_ack.sql", "utf8");
    expect(mig061).toContain("alarm_acked_at timestamptz");
    expect(mig061).toContain("public.ack_countdown_alarm");

    const apiSrc = readFileSync("app/api/timer-alarm-ack/route.ts", "utf8");
    expect(apiSrc).toContain("ack_countdown_alarm");

    const walletSrc = readFileSync("app/wallet.tsx", "utf8");
    expect(walletSrc).toContain("/api/timer-alarm-ack");
    expect(walletSrc).toContain("alarm_acked_at");

    const streakSrc = readFileSync("app/habit-streak-pill.tsx", "utf8");
    expect(streakSrc).not.toContain("habit-streak-text");
  });

  it("adds continuous multi-dot streak boost, custom S/SS/SSS badges, and accounting wiring in v1.7.0", () => {
    const mig062 = readFileSync("db/062_custom_badges_and_streak_boost.sql", "utf8");
    expect(mig062).toContain("public.child_custom_badges");
    expect(mig062).toContain("public.award_custom_badge");
    expect(mig062).toContain("'custom_badge'");
    expect(mig062).toContain("greatest(0, 15 - used)");

    const rpcSrc = readFileSync("app/api/rpc/[name]/route.ts", "utf8");
    expect(rpcSrc).toContain("custom_badge_award");
    expect(rpcSrc).toContain("award_custom_badge");

    const mutSrc = readFileSync("lib/pending-mutations.ts", "utf8");
    expect(mutSrc).toContain("custom_badge_award");

    const bookSrc = readFileSync("app/parent-account-book.tsx", "utf8");
    expect(bookSrc).toContain("custom_badge:");

    const statsSrc = readFileSync("app/growth-statistics.tsx", "utf8");
    expect(statsSrc).toContain("custom_badge:");

    const streakSrc = readFileSync("app/habit-streak-pill.tsx", "utf8");
    expect(streakSrc).toContain("is-milestone-dot");
    expect(streakSrc).toContain("habit-streak-overflow");
    expect(streakSrc).not.toContain("habit-streak-text");
  });

  it("reports truthful DLNA MediaServer + NAS firewall status and DSM 7 stop state in v1.7.1", () => {
    const bridgeSrc = readFileSync("service/home-access/bridge.py", "utf8");
    expect(bridgeSrc).toContain("'stop': False");
    expect(bridgeSrc).toContain("class TvFirewall");
    expect(bridgeSrc).toContain("combine_dlna");
    expect(bridgeSrc).toContain("192.168.50.75");
    expect(bridgeSrc).toContain("50001");
    expect(bridgeSrc).toContain("/parent-open");
    expect(bridgeSrc).toContain("/parent-close");

    const accessSrc = readFileSync("lib/server/home-access.ts", "utf8");
    expect(accessSrc).toContain("parent-open");
    expect(accessSrc).toContain("parent-close");
    expect(accessSrc).toContain("dlna_service");
    expect(accessSrc).toContain("tv_firewall");

    const routeSrc = readFileSync("app/api/parent/home-access/route.ts", "utf8");
    expect(routeSrc).toContain("'parent-open'");
    expect(routeSrc).toContain("'parent-close'");

    const tvSettingsSrc = readFileSync("app/parent-tv-settings.tsx", "utf8");
    expect(tvSettingsSrc).toContain("DLNA 服务（MediaServer）");
    expect(tvSettingsSrc).toContain("电视 DLNA 放行（NAS 防火墙）");
    expect(tvSettingsSrc).toContain("已拦截（电视不可见）");
  });

  it("diagnoses temporary_override + enforcement_failed cleanly and enables auto-exchange start gates in v1.7.5", () => {
    expect(switchOperationResultDiagnosis({ phase: "unknown", reason: "enforcement_failed" })).toContain("今日临时解除限制");
    expect(switchOperationResultDiagnosis({ cancelled_by: "parent", reason: "parent_closed_faulted" })).toContain("家长已关闭底层校验异常的会话");
    expect(switchSnapshotNotice({ online: true, temporaryOverride: true })).toContain("今日临时解除限制");
    expect(switchSnapshotNotice({ online: true, temporaryOverride: true })).not.toMatch(/emuMMC/i);

    expect(walletStartReason({ active: true, available: 0, hasLive: false, cooldown: 0, selected: 900 })).toContain("奖励小屋");
    expect(walletStartReason({ active: true, available: 0, hasLive: false, cooldown: 0, selected: 900, canAutoExchange: true })).toBe("");
    expect(tvStartReason({ available: 0, fresh: true, manualBlock: false, cooldown: false, windowOpen: true, seconds: 900 })).toContain("奖励小屋");
    expect(tvStartReason({ available: 0, fresh: true, manualBlock: false, cooldown: false, windowOpen: true, seconds: 900, canAutoExchange: true })).toBe("");
  });

  it("fixes SwitchWallet implicit-column squeeze, mobile overflow, alignment, Minecraft parity, and 3D Block World HUD in v1.7.6", () => {
    const switchWalletSrc = readFileSync("app/switch-wallet.tsx", "utf8");
    const statusIdx = switchWalletSrc.indexOf('<div className="wallet-status" role="status">');
    const fieldIdx = switchWalletSrc.indexOf('<label className="field">');
    const hintIdx = switchWalletSrc.indexOf('{autoExchangeHint&&<p className="small">{autoExchangeHint}</p>}');
    expect(statusIdx).toBeGreaterThan(-1);
    expect(fieldIdx).toBeGreaterThan(statusIdx);
    expect(hintIdx).toBeGreaterThan(statusIdx);
    expect(hintIdx).toBeLessThan(fieldIdx);

    const globalsCss = readFileSync("app/globals.css", "utf8");
    expect(globalsCss).toContain(".time-wallet .wallet-card > *");
    expect(globalsCss).toContain("grid-column: 1;");
    expect(globalsCss).toContain(".wallet-schedule-summary .schedule-window-sep");
    expect(globalsCss).toContain(".parent-tabs button {\n  white-space: nowrap;\n}");
    expect(globalsCss).toContain("grid-template-columns: repeat(2, minmax(0, 1fr));");
    expect(globalsCss).toContain(".peer-penalties,\n.peer-penalties details,\n.peer-penalties details p");

    const mcCss = readFileSync("app/theme-minecraft.css", "utf8");
    expect(mcCss).toContain('html[data-theme="minecraft"] .parent-tabs button');
    expect(mcCss).toContain('html[data-theme="minecraft"] .switch-state-chip');
    expect(mcCss).toContain('html[data-theme="minecraft"] .history-row');
    expect(mcCss).toContain('html[data-theme="minecraft"] .timer-card .eyebrow');
    expect(mcCss).toContain('html[data-theme="minecraft"] .balance-trend-chart svg text[fill="#52665b"]');

    const worldCss = readFileSync("public/world/engine/style.css", "utf8");
    expect(worldCss).toContain("white-space: nowrap; flex-shrink: 0;");
    expect(worldCss).toContain("@media (pointer: coarse), (max-width: 720px)");

    const worldPlugin = readFileSync("public/world/world/plugins/growth-island/index.js", "utf8");
    expect(worldPlugin).toContain("color: #ffffff;");
    expect(worldPlugin).toContain("height: 44px;");
    expect(worldPlugin).toContain("gi-row gi-zone-row");
    expect(worldPlugin).toContain("gi-pill is-gold");
    expect(worldPlugin).toContain("升级高阶神竿最高可一竿 +5★ 神话龙鱼");
    expect(worldPlugin).not.toContain("（最高可一竿钓上 +${odds.maxPossibleStars}★ 神话龙鱼）");
  });

  it("renders a single conditional habit check-in button inside .habit-check-actions in v1.7.7", () => {
    const pageSrc = readFileSync("app/page.tsx", "utf8");
    expect(pageSrc).toContain("resolveHabitCheckButtonState");
    expect(pageSrc).toContain('btnState.mode === "checkin" ? (');
    expect(pageSrc).not.toContain("approved.length + pending.length < h.target_count");

    const globalsCss = readFileSync("app/globals.css", "utf8");
    expect(globalsCss).toContain(".habit-check-actions .habit-check-action.is-partial");

    const mcCss = readFileSync("app/theme-minecraft.css", "utf8");
    expect(mcCss).toContain('html[data-theme="minecraft"] .child-layout .task-panel .habit-check-actions .habit-check-action.is-partial');
  });

  it("removes daily and per-action star deduction quantity caps across UI and DB migration 067 in v1.7.8", () => {
    const peerPenaltiesSrc = readFileSync("app/peer-penalties.tsx", "utf8");
    expect(peerPenaltiesSrc).not.toContain("今日还可扣");
    expect(peerPenaltiesSrc).not.toContain("remaining<r.stars");

    const parentPenaltiesSrc = readFileSync("app/parent-penalties.tsx", "utf8");
    expect(parentPenaltiesSrc).not.toContain("剩余额度");
    expect(parentPenaltiesSrc).not.toContain("Math.min(10,");

    const starRulesSrc = readFileSync("app/star-rules.tsx", "utf8");
    expect(starRulesSrc).not.toContain("可调整额度");
    expect(starRulesSrc).not.toContain("每天最多3星");

    const familyRulesSrc = readFileSync("app/family-rule-settings.tsx", "utf8");
    expect(familyRulesSrc).not.toContain("全家每日最多扣星");

    const penaltyRuleSettingsSrc = readFileSync("app/penalty-rule-settings.tsx", "utf8");
    expect(penaltyRuleSettingsSrc).toContain("max={10000}");
    expect(penaltyRuleSettingsSrc).not.toContain("max={10}");

    const sql067 = readFileSync("db/067_remove_star_deduction_limit.sql", "utf8");
    expect(sql067).not.toContain("star_daily_limit");
    expect(sql067).toContain("insufficient_stars");
    expect(sql067).toContain("peer_penalty_recent");
    expect(sql067).toContain("BETWEEN 1 AND 10000");
  });

  it("enforces Switch auto-rollback SQL/UI simplification, mob pixel art, ?v=1.7.10 cache busting, and v1.7.10 orphan-stop/diag fixes", () => {
    const worldHtml = readFileSync("public/world/index.html", "utf8");
    expect(worldHtml).toContain(`window.__homecraftAssetVersion='${APP_VERSION}'`);
    expect(worldHtml).toContain(`engine/style.css?v=${APP_VERSION}`);
    expect(worldHtml).toContain(`engine/main.js?v=${APP_VERSION}`);

    const worldPlugin = readFileSync("public/world/world/plugins/growth-island/index.js", "utf8");
    expect(worldPlugin).toContain(`./mob-art.js?v=${APP_VERSION}`);
    expect(worldPlugin).toContain(`./fish-art.js?v=${APP_VERSION}`);

    const pageSrc = readFileSync("app/page.tsx", "utf8");
    expect(pageSrc).toContain("/world/index.html?child=${encodeURIComponent((current || data.children[0]).id)}&v=${APP_VERSION}");
    expect(pageSrc).toContain("取消等待并退回");

    const walletSrc = readFileSync("app/switch-wallet.tsx", "utf8");
    expect(walletSrc).toContain("取消等待并退回");
    expect(walletSrc).not.toContain("上次同步剩余 · 待刷新");

    const parentSwitchSrc = readFileSync("app/parent-switch-status.tsx", "utf8");
    expect(parentSwitchSrc).toContain("includeOfflineWarning:true");

    const sql068 = readFileSync("db/068_switch_auto_rollback_and_cancel.sql", "utf8");
    expect(sql068).toContain("rollback_stale_switch_ops");
    expect(sql068).toContain("enforcement_failed");
    expect(sql068).toContain("timeout_rollback");
    expect(sql068).toContain("cancelled_by_user");

    const sql069 = readFileSync("db/069_switch_orphan_stop_recovery.sql", "utf8");
    expect(sql069).toContain("auto_rolled_back");
    expect(sql069).toContain("state IN ('exhausted','paused','playing')");
    expect(sql069).not.toMatch(/REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.switch_update_status/i);
  });
});
