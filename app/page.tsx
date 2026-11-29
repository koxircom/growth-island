"use client";
import {subscribeLedgerInvalidation} from "@/lib/ledger-invalidation";

import {CheckinReviewList} from "./checkin-review-list";
import {PendingBadge} from "./pending-badge";
import {pendingReviewCount,requestTime} from "@/lib/review-display";
import {SortableHabitList} from "./sortable-habit-list";
import { visibleChildHabits } from "@/lib/visible-child-habits";
import {HabitArt} from "./habit-art";
import {HabitSpeaker} from "./habit-speaker";
import {RewardArt} from "./reward-art";
import {RewardShelf,RewardStarProgress} from "./reward-shelf";
import {PenaltyRuleSettings} from "./penalty-rule-settings";
import {PeerPenalties} from "./peer-penalties";
import {effectiveEarnedStarDays,ledgerVisibleForChild} from "@/lib/earned-stars";
import {EarnedStarsTrend} from "./earned-stars-trend";
import {BalanceStarsTrend} from "./balance-stars-trend";
import {ChildQuickSwitch} from "./child-quick-switch";
import {RuleSpeaker} from "./rule-speaker";
import {rewardExplanation} from "@/lib/reward-explanation";
import {HistoryProposalReview} from "./history-proposals";
import {DeviceScheduleFields} from "./device-schedule-fields";
import {deviceScheduleReason,deviceScheduleWindowRemainingSeconds} from "@/lib/device-schedule";
import {RedemptionUndoNotice} from "./redemption-undo-notice";
import {speakChildFeedback,primeChildVoice} from "@/lib/child-voice";
import {ChildVoiceSettings} from "./child-voice-settings";
import {csvCell} from "@/lib/csv";
import {PendingMutationJournal,isJournaledMutation} from "@/lib/pending-mutations";
import {ParentAccountBook} from "./parent-account-book";
import {GrowthStatistics} from "./growth-statistics";
import {ChildHistory} from "./child-history";
import {StatusChip} from "./status-chip";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { Session } from "@/lib/client";
import {
  Home,
  Star,
  Shirt, Utensils, Droplets, Users,
  Timer as TimerIcon,
  Leaf,
  Settings,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Check,
  Plus,
  Pause,
  Play,
  Square,
  LogOut,
  Lock,
  Gift,
  TrendingUp,
  CalendarDays,
  Undo2,
  X,
  Download,
  Menu,
  WifiOff,
  BookOpen,
  Gamepad2,
  Tablet,
  Tv,
  History,
  Minus,
  Backpack,
  Moon,
  Sun,
  Heart,
  CheckCircle2,
  Circle,
  ShieldCheck,
  RefreshCw,
  Award,
} from "lucide-react";
import { ChildStarBalance } from "./child-star-balance";
import { ParentSwitchStatus } from "./parent-switch-status";
import { ParentTvSettings } from "./parent-tv-settings";
import { ParentFamilyInvites } from "./parent-family-invites";
import { StarJarCard } from "./star-jar-card";
import { BadgeWall } from "./badge-wall";
import { CustomBadgeModal } from "./custom-badge-modal";
import { HabitStreakPill } from "./habit-streak-pill";
import { resolveHabitCheckButtonState } from "@/lib/habit-check-button";
import { FlyingStars } from "./flying-stars";
import { ThemeSwitcher } from "./theme-switcher";
import { useTheme } from "./theme-provider";
import { MinecraftGrassBlock, MinecraftStar } from "./minecraft-art";
import { getPinnedWishId, PINNED_WISH_EVENT, PINNED_WISH_STORAGE_KEY, setPinnedWishId } from "@/lib/star-jar";
import { serverClock } from "@/lib/server-clock";
import { focusDurationSeconds } from "@/lib/focus-duration";
import { validRecordDate } from "@/lib/record-date";
import { configured, auth, rpc, synchronizeServerClock } from "@/lib/client";
import { createRequestId, withMutationLock } from "@/lib/mutation";
import {
  balance, checkinHabitName,
  formatTimezoneLabel,
  formatAccountLabel,
  newestFirst, latestCheckin, visibleHabits, redemptionName, gameSecondsRemaining, habitIcon,
  Checkin,
  Child,
  countFor,
  Dashboard,
  elapsed,
  formatDuration,
  Habit,
  localDay,
  offsetDay,
  progress,
  Reward,
  safeError,
  scheduled,
  habitCategory,
  approvedActivityCount,
  Timer,
  weekday,
} from "@/lib/model";
import { ChildAvatar, PhotoUpload } from "./child-photo";
import { SavingsVaultCard } from "./savings-vault-card";
import { redemptionSavingsImpact, SAVINGS_DROP_WARNING_VOICE } from "@/lib/savings-interest";
import { APP_GITHUB_URL, APP_VERSION } from "@/lib/version";
import { Animal, Island } from "./art";
import { GrowthGarden } from "./growth-garden";
import { checkinFeedback, type GrowthFeedback } from "@/lib/growth-feedback";
import { describePlayFinishOutcome } from "@/lib/play-agreement-outcome";
import {enableCountdownSound} from "@/lib/countdown-audio";
import { NativeTimerSync } from "./native-timer-sync";

import {ParentStarRules,ChildStarRules,TimezoneStarNotice} from "./star-rules";
import {TimeWallet,WalletCountdownBridge,DevicesPanel,ManualStarsForm} from "./wallet";
import {switchActiveSessionForBinding,switchSessionView} from "@/lib/switch-wallet";
import {switchChildStatusHint} from "@/lib/switch-status";
import {
  PlayBackfillDialog,
  PlayChargeSummaryCard,
  TimeBackfillReview,
  PlayAgreementRateSettings,
} from "./play-backfill-modal";
import {
  BACKFILL_HELP_VOICE,
  DUAL_SYNC_HELP_VOICE,
  FOCUS_MODE_HELP_VOICE,
  PLAY_DURATION_PRESETS,
  PLAY_MODE_HELP_VOICE,
  PLAY_STARTED_VOICE,
  TIMER_INTRO_VOICE,
  describePlaySelectionSpeech,
  formatPlayRate,
  playDurationSeconds,
  previewChildPlayCharge,
  resolvedPlayRates,
  timerActivityTitle,
  type PlayActivityType,
} from "@/lib/play-agreement";
import { ParentHabitRules } from "./parent-habit-rules";
import { habitTemplates } from "@/lib/habit-templates";
import { rewardTemplates, rewardTemplateName } from "@/lib/reward-templates";
const icons: Record<string, typeof Star> = {
  star: Star,
  shirt: Shirt, meal: Utensils, wash: Droplets, water: Droplets, family: Users,
  book: BookOpen,
  focus: TimerIcon,
  game: Gamepad2,
  bag: Backpack,
  tidy: Leaf,
  moon: Moon,
  sport: Sun,
  heart: Heart,
};
const dayNames = ["日", "一", "二", "三", "四", "五", "六"];
const colors = ["#5b9c8c", "#de947c", "#85a7c5", "#ad9bc3"];
const VALID_PAGES = new Set<Page>(["penalties", "home", "child", "timer", "growth", "rewards", "history", "parent"]);
type Page = "penalties" | "home" | "child" | "timer" | "growth" | "rewards" | "history" | "parent";
export default function App() {
  const { theme, copy } = useTheme();
  const isMc = theme === "minecraft";
  const [session, setSession] = useState<Session | null>(null),
    [authReady, setAuthReady] = useState(false),
    [data, setData] = useState<Dashboard | null>(null),
    [loading, setLoading] = useState(false),
    [dashboardLoaded, setDashboardLoaded] = useState(false),
    [error, setError] = useState(""),
    [toast, setToast] = useState(""),
    [busy, setBusy] = useState(false),
    [page, setPage] = useState<Page>("home"),
    [childId, setChildId] = useState(""),
    [timerSyncBoth, setTimerSyncBoth] = useState(false),
    [date, setDate] = useState(""),
    [parentToken, setParentToken] = useState(""),
    [parentUntil, setParentUntil] = useState(0),
    [showUnlock, setShowUnlock] = useState(false),
    [unlockError, setUnlockError] = useState(""),
    [modal, setModal] = useState<{ kind: string; item?: any } | null>(null),
    [feedback, setFeedback] = useState<GrowthFeedback | null>(null),
    [online, setOnline] = useState(true);
  const unlockDestination = useRef<Page>("parent");
  const [parentTab,setParentTab] = useState("children");
  const authGeneration = useRef(0);
  const snapshotVersion = useRef(0), previousToday = useRef(""), unlockVersion = useRef(0);
  const checkinOriginRef = useRef<{ x: number; y: number } | null>(null);
  const deepLinkApplied = useRef(false);
  const [pinnedWishId, setPinnedWishState] = useState<string | null>(null);
  const lock = useRef(false),
    reqs = useRef<Record<string, string>>({});
  useEffect(() => {
    setUnlockError("");
  }, [showUnlock]);
  const load = useCallback(async () => {
    if (!configured || lock.current) return;
    const version = ++snapshotVersion.current;
    const generation = authGeneration.current;
    setLoading(true);
    try {
      const v = await rpc<Dashboard | null>("get_dashboard");
      if (generation !== authGeneration.current || version !== snapshotVersion.current) return;
      setDashboardLoaded(true);
      setData(v?.family ? v : null);
      if (v?.family) {
        let initialChildId: string | null = null;
        if (!deepLinkApplied.current && typeof window !== "undefined") {
          deepLinkApplied.current = true;
          const sp = new URLSearchParams(window.location.search);
          const qView = sp.get("view") as Page | null;
          const qChild = sp.get("child");
          if (qChild && v.children.some((c) => c.id === qChild)) {
            initialChildId = qChild;
          }
          if (qView && VALID_PAGES.has(qView)) {
            setPage(qView);
          }
          if (sp.has("view") || sp.has("child")) {
            const clean = new URL(window.location.href);
            clean.searchParams.delete("view");
            clean.searchParams.delete("child");
            window.history.replaceState(window.history.state, "", clean.pathname + clean.search + clean.hash);
          }
        }
        setChildId((old) => initialChildId || old || v.children[0]?.id || "");
        const nextToday = localDay(v.family.timezone, new Date(serverClock.now() ?? Date.now())), prior = previousToday.current;
        previousToday.current = nextToday;
        setDate((old) => !old || old === prior ? nextToday : old);
      }
      setError("");
    } catch (e) {
      if (generation === authGeneration.current && version === snapshotVersion.current) setError(safeError(e));
    } finally {
      if (generation === authGeneration.current && version === snapshotVersion.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    if ("serviceWorker" in navigator)
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    if (!configured) {
      setAuthReady(true);
      return;
    }
    auth.getSession().then(({ data, stale }) => {
      if (!stale) setSession(data.session);
      setAuthReady(true);
    }).catch(() => { setAuthReady(true); setError("无法连接家庭服务器，请检查网络后刷新。"); });
    const { data: s } = auth.onAuthStateChange((_e, s) => {
      authGeneration.current++;
      snapshotVersion.current++;
      unlockVersion.current++;
      previousToday.current = "";
      setDashboardLoaded(false);
      setSession(s);
      setData(null);
      setChildId("");
      setDate("");
      setParentToken("");
      setParentUntil(0);
      setPage("home");
      setModal(null);
      setShowUnlock(false);
      setBusy(false);
      setLoading(false);
      setError("");
      setFeedback(null);
      reqs.current = {};
    });
    return () => s.subscription.unsubscribe();
  }, []);
  useEffect(() => {
    if (session) void load();
  }, [session, load]);
  useEffect(()=>{
    const reload=()=>void load();window.addEventListener("island-child-access-changed",reload);
    return ()=>window.removeEventListener("island-child-access-changed",reload);
  },[load]);
  useEffect(()=>{
    let waiting:ReturnType<typeof setTimeout>|undefined;
    const refresh=()=>{if(lock.current){waiting=setTimeout(refresh,50);return;}void load();};
    const unsubscribe=subscribeLedgerInvalidation(data?.ledger_read_scope?.channel_id||"",refresh);
    return ()=>{unsubscribe();if(waiting!==undefined)clearTimeout(waiting)};
  },[data?.ledger_read_scope?.channel_id,load]);
  useEffect(() => {
    const check = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine && session) void load();
    };
    window.addEventListener("online", check);
    window.addEventListener("offline", check);
    const v = () => {
      if (!document.hidden && session) void load();
    };
    document.addEventListener("visibilitychange", v);
    window.addEventListener("focus", v);
    window.addEventListener("pageshow", v);
    const hasPendingSwitch = Boolean((data?.switch_sessions || []).some((s) => s.pending || s.state === "pending"));
    const interval = setInterval(() => {
      if (session && !document.hidden) void load();
    }, hasPendingSwitch ? 1500 : data?.tv_settings?.device_id || data?.switch_settings?.enabled ? 5000 : 30000);
    return () => {
      window.removeEventListener("online", check);
      window.removeEventListener("offline", check);
      document.removeEventListener("visibilitychange", v);
      window.removeEventListener("focus", v);
      window.removeEventListener("pageshow", v);
      clearInterval(interval);
    };
  }, [session, load, data?.tv_settings?.device_id, data?.switch_settings?.enabled, data?.switch_sessions]);
  useEffect(() => {
    setPinnedWishState(getPinnedWishId(childId));
    const syncPinned = () => setPinnedWishState(getPinnedWishId(childId));
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === PINNED_WISH_STORAGE_KEY) syncPinned();
    };
    window.addEventListener(PINNED_WISH_EVENT, syncPinned);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(PINNED_WISH_EVENT, syncPinned);
      window.removeEventListener("storage", onStorage);
    };
  }, [childId]);
  useEffect(() => {
    if (showUnlock) window.dispatchEvent(new CustomEvent("gi-voice-dismiss"));
  }, [showUnlock]);
  useEffect(() => {
    if (!feedback) return;
    const timeout = setTimeout(() => setFeedback(null), 2600);
    return () => clearTimeout(timeout);
  }, [feedback]);
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToast(""), 8000);
      return () => clearTimeout(t);
    }
  }, [toast]);
  useEffect(() => {
    if (parentToken) {
      const t = setTimeout(
        () => {
          setParentToken("");
          setParentUntil(0);
        },
        Math.max(0, parentUntil - Date.now()),
      );
      return () => clearTimeout(t);
    }
  }, [parentToken, parentUntil]);
  async function lockParent() {
    if(busy)return;
    setBusy(true);
    try {await auth.signOut();setParentToken("");setParentUntil(0);setPage("home");setModal(null);}
    catch(e){setError("锁定未确认，请重试。"+safeError(e));}
    finally{setBusy(false);}
  }
  const photoRefreshPending = useRef(false);
  const refreshAfterPhoto = useCallback(() => {
    if (lock.current) { photoRefreshPending.current = true; return; }
    void load();
  }, [load]);
  useEffect(() => {
    if (!busy && photoRefreshPending.current) {
      photoRefreshPending.current = false;
      void load();
    }
  }, [busy, load]);
  const pendingJournal = useRef(new PendingMutationJournal());
  async function mutate(
    action: string,
    payload: Record<string, unknown>,
    key?: string,
  ) {
    const generation = authGeneration.current;
    return withMutationLock(lock, (value) => {
      if (generation === authGeneration.current) setBusy(value);
    }, async () => {
      if (page !== "parent") primeChildVoice();
      snapshotVersion.current++;
      setLoading(false);
      setError("");
      try {
        const k = key || JSON.stringify([action, payload]);
        const durable = isJournaledMutation(action) ? await pendingJournal.current.prepare(data?.family.id || "",action,payload) : null;
        const id = durable?.id || reqs.current[k] || (reqs.current[k] = createRequestId());
        const d = await rpc<Dashboard>("family_mutate", {
          p_action: action,
          p_payload: payload,
          p_request_id: id,
          p_parent_token: parentToken || null,
        });
        if (durable) pendingJournal.current.complete(durable);
        if (generation !== authGeneration.current) return;
        snapshotVersion.current++;
        setData(d);
        setDashboardLoaded(true);
        delete reqs.current[k];
        const redeemed = action === "redeem"
          ? (d.redemptions.find(r => r.request_id === id)
            || newestFirst(d.redemptions.filter(r => r.reward_id === payload.reward_id && r.child_id === payload.child_id), r => r.created_at)[0]
            || null)
          : null;
        const redeemedReward = redeemed ? d.rewards.find(r => r.id === redeemed.reward_id) : null;
        const switchRedeem = !!redeemedReward && !!d.switch_settings?.enabled && redeemedReward.kind === "device_time" && redeemedReward.device_id === d.switch_settings.device_id;
        const tvRedeem = !!redeemedReward && redeemedReward.kind === "device_time" && redeemedReward.device_id === d.tv_settings?.device_id;
        const approvedDeviceRedeem = redeemed?.status === "approved" && redeemedReward?.kind === "device_time";
        const switchAction = !!d.switch_settings?.enabled && (
          ((action === "device_time_start") && payload.device_id === d.switch_settings.device_id) ||
          (action === "play_timer_start" && typeof payload.switch_binding_id === "string" && payload.switch_binding_id.length > 0) ||
          action === "play_switch_extend" ||
          ((action === "device_time_extend" || action === "device_time_stop") && typeof payload.id === "string" && (d.switch_sessions || []).some(s => s.id === payload.id && s.device_id === d.switch_settings?.device_id))
        );
        const savedFeedback = action === "checkin"
          ? checkinFeedback(data?.checkins || [], d.checkins, payload.habit_id, payload.day)
          : null;
        const playFinishOutcome =
          action === "timer_finish" || action === "play_timer_finish_batch"
            ? describePlayFinishOutcome(
                data,
                d,
                action === "timer_finish"
                  ? [String(payload.id || "")]
                  : Array.isArray(payload.ids)
                    ? payload.ids.map(String)
                    : [],
                Boolean(payload.kept_agreement),
              )
            : null;
        setToast(action === "redeem" ? "" : action === "redeem_undo" ? "已撤销兑换，星星已退回；如有未用时间也已收回。"
          : switchAction && (action === "device_time_start" || action === "device_time_extend" || action === "play_timer_start" || action === "play_switch_extend") ? "正在通知 Switch 主机…"
          : switchAction && action === "device_time_stop" ? "已取消，时间已退回钱包。"
          : action === "play_timer_start" ? (payload.kind === "focus" ? "已开始专注计时" : "已开始娱乐计时并记录扣减")
          : playFinishOutcome ? playFinishOutcome.toast
          : action === "time_backfill_submit" ? (payload.approve_now ? "已确认补记并扣除" : "已提交补记，等待家长确认")
          : action === "time_backfill_withdraw" ? "已撤回补记申请"
          : action === "time_backfill_review" ? (payload.approve ? "已确认补记并扣除" : "已退回补记申请")
          : action === "play_rates_save" ? "娱乐约定扣星标准已保存"
          : action === "custom_badge_award" ? "已颁发成长徽章并自动奖励星星！"
          : savedFeedback?.message || "已保存到家庭小岛");
        setFeedback(payload.day === previousToday.current ? savedFeedback : null);
        if (page !== "parent") {
          const childMessage = savedFeedback?.message || playFinishOutcome?.voice || (switchAction ? ({
            device_time_start: "正在通知 Switch 主机。",
            play_timer_start: "正在通知 Switch，连上后就能开始玩啦。",
            play_switch_extend: "正在给 Switch 加时间。",
            device_time_extend: "正在给 Switch 加时间。",
            device_time_stop: "已经帮你取消并退回时间啦。",
          } as Record<string,string>)[action] : ({
            redeem: switchRedeem ? "Switch余额已累加，不会立即启动。" : tvRedeem ? "兑换成功，电视时间已经存好啦，准备好再开始使用。" : approvedDeviceRedeem ? "兑换成功，时间已经存好啦，准备好再开始使用。" : "愿望已经提交啦，等家长确认后就能使用。",
            history_submit: '已经交给家长确认啦，星星暂时不变。',
            history_withdraw: '这次申请已经撤回啦。',
            undo_checkin: "这次记录已经撤销，可以重新来。",
            timer_start: payload.kind === "focus" ? "准备好啦，先专心做这一小段吧。" : "计时开始啦，记得按约定结束哦。",
            play_timer_start: payload.kind === "focus" ? "准备好啦，先专心做这一小段吧。" : PLAY_STARTED_VOICE,
            timer_pause: "已经暂停，休息一下也没关系。",
            timer_resume: "我们继续这一小段吧。",
            time_backfill_submit: "已经交给家长确认啦，星星暂时不变。",
            time_backfill_withdraw: "这次申请已经撤回啦。",
          } as Record<string,string>)[action]);
          if (childMessage) speakChildFeedback(childMessage);
        }
        return d;
      } catch (e) {
        if (generation !== authGeneration.current) return;
        const message = safeError(e);
        setError(message);
        if (page !== "parent") {
          speakChildFeedback(!navigator.onLine ? "网络暂时断开了，别着急，联网后再试一次。"
            : /星星不足|insufficient_stars/.test(message) ? "星星还不够，慢慢积累就好。"
            : /时间不足|insufficient_device_time/.test(message) ? "可用时间还不够，先去奖励小屋看看吧。"
            : /允许时段|超过允许时段|device_outside_allowed_time|device_time_exceeds_window/.test(message) ? "现在不在允许玩游戏的时段内，或者时间超出了约定结束时间，先休息一下吧。"
            : /冷却|休息|cooldown/.test(message) ? "现在是休息时间，休息好了再来吧。"
            : /parent|token|PIN|家长/i.test(message) ? "这一步需要家长帮忙，我们请家长来看看。"
            : "这次操作还没确认成功，别着急，看看提示再试一次。");
        }
        const parentUnlockRequired = action === "undo_checkin"
          ? typeof e === "object" && e !== null && "message" in e
            && (e.message === "parent_required" || e.message === "spent_stars_requires_parent")
          : action !== "checkin" && action !== "redeem_undo" && /parent|token|PIN|家长/i.test(message);
        if (parentUnlockRequired) {
          setParentToken("");
          setShowUnlock(true);
        }
      }
    });
  }

  const activeMobileNavPage = page === "child" || page === "history" ? "home" : page;

  function nav(p: Page) {
    window.dispatchEvent(new CustomEvent("gi-voice-dismiss"));
    if (p === "parent" && !parentToken) {
      unlockDestination.current = "parent";
      setShowUnlock(true);
      return;
    }
    setFeedback(null);
    setPage(p);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  const current =
    data?.children.find((c) => c.id === childId) || data?.children[0];
  const today = data ? localDay(data.family.timezone, new Date(serverClock.now() ?? Date.now())) : "";
  const selectedDay = date || today;
  const activeChildId = current?.id || "";
  async function undoHabitCheckins(items: Checkin[]) {
    if (!items.length) return;
    const ordered = newestFirst(items, (c) => c.created_at);
    const generation = authGeneration.current;
    return withMutationLock(
      lock,
      (value) => {
        if (generation === authGeneration.current) setBusy(value);
      },
      async () => {
        if (page !== "parent") primeChildVoice();
        snapshotVersion.current++;
        setLoading(false);
        setError("");
        try {
          let undoneCount = 0;
          for (const item of ordered) {
            const d = await rpc<Dashboard>("family_mutate", {
              p_action: "undo_checkin",
              p_payload: { id: item.id },
              p_request_id: createRequestId(),
              p_parent_token: parentToken || null,
            });
            if (generation !== authGeneration.current) return;
            snapshotVersion.current++;
            setData(d);
            setDashboardLoaded(true);
            undoneCount++;
          }
          setToast(undoneCount > 1 ? `已撤销今日 ${undoneCount} 次打卡` : "已保存到家庭小岛");
          setFeedback(null);
          if (page !== "parent") {
            speakChildFeedback("这次记录已经撤销，可以重新来。");
          }
        } catch (e) {
          if (generation !== authGeneration.current) return;
          const message = safeError(e);
          setError(message);
          if (page !== "parent") {
            speakChildFeedback(
              !navigator.onLine
                ? "网络暂时断开了，别着急，联网后再试一次。"
                : /parent|token|PIN|家长/i.test(message)
                  ? "这一步需要家长帮忙，我们请家长来看看。"
                  : "这次操作还没确认成功，别着急，看看提示再试一次。",
            );
          }
          const parentUnlockRequired =
            typeof e === "object" &&
            e !== null &&
            "message" in e &&
            (e.message === "parent_required" || e.message === "spent_stars_requires_parent");
          if (parentUnlockRequired) {
            setParentToken("");
            setShowUnlock(true);
          }
        }
      },
    );
  }
  useEffect(() => {
    setPinnedWishState(activeChildId ? getPinnedWishId(activeChildId) : null);
    const sync = () => setPinnedWishState(activeChildId ? getPinnedWishId(activeChildId) : null);
    const onStorage = (e: StorageEvent) => {
      if (e.key === PINNED_WISH_STORAGE_KEY) sync();
    };
    window.addEventListener(PINNED_WISH_EVENT, sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(PINNED_WISH_EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, [activeChildId]);
  function selectChild(id: string, p: Page = "child") {
    window.dispatchEvent(new CustomEvent("gi-voice-dismiss"));
    setFeedback(null);
    setChildId(id);
    setDate(today);
    setPage(p);
  }
  if (!authReady)
    return (
      <div className="center-screen">
        <Island />
        <h2>正在驶向成长小岛…</h2>
      </div>
    );
  if (!configured)
    return (
      <AuthShell>
        <span className="eyebrow">准备启航</span>
        <h1>小岛还差最后一步</h1>
        <p>
          应用已准备好，但数据库尚未连接。请部署者配置本地数据库
          连接与家长账号，并执行数据库迁移。
        </p>
        <div className="notice">
          这里不会用本地缓存冒充真实数据库。连接完成后，两个孩子的记录才能安全保存与跨设备同步。
        </div>
        <p className="small">
          部署步骤见项目中的部署说明。无需提供真实孩子姓名。
        </p>
      </AuthShell>
    );
  if (!session) return <Login />;
  if (!data) {
    return (
      <AuthShell>
        {!dashboardLoaded ? (
          <><h2>{loading ? "正在读取家庭记录…" : "暂时无法读取家庭记录"}</h2>
          {!loading && <button className="primary" onClick={() => void load()}>重新读取</button>}</>
        ) : (
          <>
            <h1>欢迎创建你的成长小岛</h1>
            <p>为两个孩子准备独立空间。先用昵称开始，以后随时调整。</p>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                const f = new FormData(e.currentTarget);
                try {
                  await rpc("create_family", {
                    p_name: f.get("name"),
                    p_timezone: f.get("timezone"),
                  });
                  await load();
                } catch (e) {
                  setError(safeError(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Field label="家庭小岛名称">
                <input
                  name="name"
                  defaultValue="我们家的成长小岛"
                  required
                  maxLength={40}
                />
              </Field>
              <Field label="家庭时区">
                <select name="timezone">
                  <option>Asia/Shanghai</option>
                  <option>Asia/Singapore</option>
                  <option>America/New_York</option>
                  <option>Europe/London</option>
                </select>
              </Field>
              <button disabled={busy} className="primary">
                创建两个孩子的空间 <ArrowRight size={18} />
              </button>
            </form>
            <button
              className="text-button"
              onClick={() => void auth.signOut().catch((e) => setError(safeError(e)))}
            >
              退出账号
            </button>
          </>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </AuthShell>
    );
  }
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a
          href="#"
          className="brand"
          onClick={(e) => {
            e.preventDefault();
            nav("home");
          }}
        >
          <span className="brand-icon">
            {isMc ? <MinecraftGrassBlock size={26} /> : <Leaf size={25} />}
          </span>
          <div>
            {copy.brandName}<small>{copy.brandSub}</small>
          </div>
        </a>
        <p className="nav-label">{copy.navGroupLabel}</p>
        <nav>
          {(
            [
              { p: "home", i: Home, t: copy.homeNav },
              { p: "timer", i: TimerIcon, t: copy.timerNav },
              { p: "growth", i: TrendingUp, t: copy.growthNav },
              { p: "rewards", i: Gift, t: copy.rewardsNav },
              { p: "penalties", i: ShieldCheck, t: copy.penaltiesNav },
            ] as const
          ).map((n) => (
            <button
              key={n.p}
              className={`nav-item ${page === n.p ? "active" : ""}`}
              onClick={() => nav(n.p)}
            >
              <n.i size={21} />
              {n.t}
              {page === n.p && <span className="nav-dot" />}
            </button>
          ))}
        </nav>
        <div className="sidebar-children">
          <p className="nav-label">{copy.childrenSectionLabel}</p>
          {data.children.map((c) => (
            <button
              key={c.id}
              className={`child-link ${page === "child" && c.id === current?.id ? "chosen" : ""}`}
              onClick={() => selectChild(c.id)}
            >
              <ChildAvatar child={c} size={44} />
              <span className="child-link-identity">
                <span className="child-link-name" title={c.nickname}>{c.nickname}</span>
                <ChildStarBalance data={data} child={c} />
              </span>
              <ChevronRight size={16} />
            </button>
          ))}
        </div>
        <div className="sidebar-bottom">
          <div className="kind-note">
            <Heart size={19} />
            <p>
              {copy.kindNote[0]}
              <br />
              {copy.kindNote[1]}
            </p>
          </div>
          <div className="sidebar-theme-row">
            <ThemeSwitcher compact />
          </div>
          <button
            className={`nav-item ${page === "parent" ? "active" : ""}`}
            onClick={() => nav("parent")}
          >
            <Settings size={20} />
            {copy.parentNav}
            <Lock size={14} />
          </button>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <span className="breadcrumb">
            <span className="breadcrumb-family">{data.family.name}</span>
            <ChevronRight size={15} />
            <strong>
              {
                {
                  home: copy.homeNav,
                  child: current?.nickname || copy.childCardSub,
                  timer: copy.timerNav,
                  growth: copy.growthNav,
                  rewards: copy.rewardsNav,
                  penalties: copy.penaltiesNav,
                  parent: copy.parentNav,
                  history: "成长记录",
                }[page]
              }
            </strong>
          </span>
          <div className="top-actions">
            {pendingReviewCount(data) > 0 && (
              <button className="secondary review-shortcut" aria-label={`待确认 ${pendingReviewCount(data)} 项`} disabled={busy} onClick={()=>{setParentTab("review");nav("parent");}}>待确认<PendingBadge count={pendingReviewCount(data)}/></button>
            )}
            <a
              className="world-entry-btn topbar-world-btn"
              href={(current || data.children[0]) ? `/world/index.html?child=${encodeURIComponent((current || data.children[0]).id)}&v=${APP_VERSION}` : `/world/index.html?v=${APP_VERSION}`}
              aria-label="进入方块世界"
              title={(current || data.children[0]) ? `进入 ${(current || data.children[0]).nickname} 的方块世界` : "进入方块世界"}
            >
              <span className="topbar-world-full">进入方块世界 ⛏</span>
              <span className="topbar-world-short" aria-hidden="true">方块世界 ⛏</span>
            </a>
            <ThemeSwitcher />
            <ChildVoiceSettings/>
            <StatusChip online={online} />
            <button
              className={"parent-pill "+(parentToken?"parent-unlocked":"parent-locked")}
              aria-label={parentToken ? "已解锁家长权限 · 点击锁定" : "已锁定 · 点击解锁家长权限"}
              disabled={busy}
              onClick={() =>
                parentToken ? void lockParent() : (unlockDestination.current = "parent", setShowUnlock(true))
              }
            >
              <Lock size={16} />
              <span>{parentToken ? "锁定家长" : "家长解锁"}</span>
            </button>
          </div>
        </header>
        {!online && (
          <div className="notice" role="status">
            <WifiOff size={18} />
            网络断开，暂时不能打卡。计时仍按实际时间计算，联网后同步。
          </div>
        )}
        {error && (
          <div className="error" role="alert">
            {error}
            <button aria-label="关闭提示" onClick={() => setError("")}>
              <X size={16} />
            </button>
          </div>
        )}
        <WalletCountdownBridge data={data}/>
        {page === "home" && (
          <>
            <div className="heading">
              <div>
                <span className="eyebrow">每一小步，都闪闪发光</span>
                <h1>
                  欢迎回到{copy.brandName} <span className="sun-mark">{isMc ? "⛏" : "☀"}</span>
                </h1>
                <p>不着急，今天也按照自己的节奏慢慢长大。</p>
              </div>
              <div className="date-chip">
                <CalendarDays size={18} />
                {today.slice(5).replace("-", "月")}日 · 星期
                {dayNames[weekday(today)]}
              </div>
            </div>
            <section className="hero">
              <div className="hero-copy">
                <span className="pill">{copy.heroPill}</span>
                <h2>
                  {copy.heroTitle[0]}
                  <br />
                  {copy.heroTitle[1]}
                </h2>
                <p>
                  {copy.heroBody[0]}
                  <br />
                  {copy.heroBody[1]}
                </p>
                <div className="hero-foot">
                  <span className="tiny-stars">{isMc ? "◆ ✦ ◆" : "✧ ✦ ✧"}</span>
                  {copy.heroFoot}
                </div>
              </div>
              <Island />
            </section>
            <SectionTitle
              title={copy.homePickTitle}
              sub={copy.homePickSub}
            />
            <div className="children-grid">
              {data.children.map((c) => (
                <ChildCard
                  key={c.id}
                  child={c}
                  data={data}
                  today={today}
                  onClick={() => selectChild(c.id)}
                />
              ))}
            </div>
            <div className="home-bottom">
              <section className="soft-card">
                <div className="section-icon mint">
                  <Leaf />
                </div>
                <div>
                  <h3>专注，从 5 分钟开始</h3>
                  <p>先完成一小段，再休息一下。开始本身就很棒。</p>
                </div>
                <button
                  className="round-arrow"
                  aria-label="进入专注计时"
                  onClick={() => nav("timer")}
                >
                  <ArrowRight />
                </button>
              </section>
              <section className="soft-card warm">
                <div className="section-icon peach">
                  <Heart />
                </div>
                <div>
                  <h3>一起，而不是比较</h3>
                  <p>在家长空间，看见每个孩子相对自己的进步。</p>
                </div>
                <button
                  className="round-arrow"
                  aria-label="查看双人成长"
                  onClick={() => nav("growth")}
                >
                  <ArrowRight />
                </button>
              </section>
            </div>
          </>
        )}
        {page === "penalties" && <PeerPenalties data={data} onSaved={load}/>}
        {page === "child" && current && (
          <>
            
            <div className="heading child-compact-heading">
              <div className="profile-heading">
                <ChildAvatar child={current} size={80} />
                <div>
                  <h1 className="child-island-name">{current.nickname}</h1>
                  <p className="child-island-slogan">{copy.childSlogan}</p>
                  
                </div>
              </div>
              <div className="child-heading-actions">
                <div className="star-badge" aria-label={current.nickname+"的可用星星："+balance(data,current.id)}>
                  {isMc ? <MinecraftStar size={22} /> : <Star fill="currentColor" size={22} />}
                  {balance(data, current.id)}
                </div>
              </div>
            </div>
            <div className="child-layout">
              <section className="panel task-panel">
                <div className="panel-heading child-task-heading">
                  <h2>{selectedDay === today ? "今日小任务" : "小任务"}</h2>
                  <button className="secondary child-history-action" onClick={() => nav("history")}><BookOpen size={18}/>成长记录</button>
                </div>
                <div className="child-task-tools">
                  <DatePicker
                    value={selectedDay}
                    today={today}
                    onChange={setDate}
                  />
                </div>
                <div className="progress-summary">
                  <span>
                    {progress(data, current.id, selectedDay).rest
                      ? "今天是休息日 🌿"
                      : !progress(data,current.id,selectedDay).total ? "今天没有日常目标" : `日常已完成 ${progress(data, current.id, selectedDay).done} / ${progress(data, current.id, selectedDay).total} 次`}
                  </span>
                  <strong>
                    {progress(data, current.id, selectedDay).rest
                      ? "休息也很重要"
                      : !progress(data,current.id,selectedDay).total ? "—" : progress(data, current.id, selectedDay).rate + "%"}
                  </strong>
                </div>
                <div className="progress-track">
                  <i
                    style={{
                      width: progress(data, current.id, selectedDay).rate + "%",
                      background: current.color,
                    }}
                  />
                </div>
                {progress(data, current.id, selectedDay).rest ? (
                  <div className="empty">今天不用完成任务，好好休息吧。</div>
                ) : (
                  <ChildDayHabitList childId={current.id} day={selectedDay} disabled={busy||!online||selectedDay!==today}
                    habits={visibleChildHabits(data, current.id, selectedDay)}>
                    {(h) => {
                        const approved = data.checkins.filter(
                          (c) =>
                            c.habit_id === h.id &&
                            c.day === selectedDay &&
                            c.status === "approved",
                        );
                        const pending = data.checkins.filter(
                          (c) =>
                            c.habit_id === h.id &&
                            c.day === selectedDay &&
                            c.status === "pending",
                        );
                        const finished = approved.length >= h.target_count;
                        const btnState = resolveHabitCheckButtonState({
                          name: h.name,
                          targetCount: h.target_count,
                          approvedCount: approved.length,
                          pendingCount: pending.length,
                        });
                        return (
                          <article
                            key={h.id}
                            className={`task-row ${finished ? "complete" : ""}`}
                          >
                            <div
                              className="task-icon"
                              style={{
                                background: h.color + "18",
                                color: h.color,
                              }}
                            >
                              <HabitArt name={h.name} icon={habitIcon(h.icon)}/>
                            </div>
                            <div className="task-text">
                              <div className="habit-title-voice"><h3>{h.name}</h3><HabitSpeaker name={h.name} id={h.id} childId={h.child_id} parentToken={parentToken}/></div>
                              <p>
                                {h.target_minutes
                                  ? `${h.target_minutes} 分钟 · `
                                  : ""}
                                {h.target_count > 1
                                  ? `${approved.length}/${h.target_count} 次 · `
                                  : ""}
                                <Star size={12} /> +{h.stars} 星星
                                {pending.length > 0 && (
                                  <span className="pending">
                                    {" "}
                                    · {pending.length} 次待家长确认
                                  </span>
                                )}
                              </p>
                              <HabitStreakPill data={data} childId={current.id} habit={h} day={selectedDay} today={today}/>
                            </div>
                              <div className="habit-check-actions">
                              {btnState.mode === "checkin" ? (
                              <button type="button" className={`check-button habit-check-action${btnState.isPartial ? " is-partial" : ""}`} aria-label={btnState.ariaLabel} disabled={busy} aria-disabled={!online} data-explainable={!online} onClick={(e)=>{
                                if(!online){speakChildFeedback("网络暂时断开了，联网后再打卡，你的努力没有白费。");return;}
                                const rect = e.currentTarget.getBoundingClientRect();
                                checkinOriginRef.current = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
                                void mutate("checkin",{habit_id:h.id,day:selectedDay});
                              }}><Circle size={18}/><span>{btnState.label}</span></button>
                              ) : (
                              <button type="button" className={`check-button habit-check-status habit-check-toggle ${btnState.tone==="awaiting"?'awaiting':'done-label'}`}
                                aria-label={btnState.ariaLabel}
                                disabled={busy} aria-disabled={!online} data-explainable={!online} onClick={()=>{
                                  if(!online){speakChildFeedback("网络暂时断开了，联网后再打卡，你的努力没有白费。");return;}
                                  void undoHabitCheckins([...approved,...pending]);
                                }}>
                                {btnState.tone==="awaiting"?<TimerIcon size={18}/>:<CheckCircle2 size={18}/>}
                                <span>{btnState.label}</span>
                              </button>
                              )}
                              </div>
                          </article>
                        );
                      }}
                  </ChildDayHabitList>
                )}
                <p className="gentle-note">
                  <Heart size={14} />
                  没做完也没关系，明天可以再尝试。
                </p>
              </section>
              <div className="side-stack">
                <ChildQuickSwitch children={data.children} value={current.id} onChange={id=>selectChild(id,"child")}/>
                <WeekCalendar data={data} child={current} today={today} />
                <GrowthGarden key={current.id} child={current}
                  done={approvedActivityCount(data,current.id,today)}
                  rest={progress(data, current.id, today).rest}
                  feedback={feedback} onFocus={() => nav("timer")} />
                <StarJarCard data={data} child={current} onGoRewards={() => nav("rewards")} />
                <BadgeWall
                  data={data}
                  child={current}
                  today={today}
                  compact
                  allowCelebration
                  onAwardCustomBadge={parentToken ? () => setModal({ kind: "customBadge", item: { child_id: current.id } }) : undefined}
                />
                <div className="child-sidebar-stats">
                  <GrowthCards data={data} child={current} today={today} />
                </div>
              </div>
            </div>
            <TimeWallet data={data} child={current} busy={busy} mutate={mutate} parentUnlocked={!!parentToken}/>
            <ChildStarRules key={current.id} data={data} child={current}/>
          </>
        )}
        {page === "timer" && current && (
          <>
            <div className="heading timer-page-heading">
              <div>
                <span className="eyebrow">自己定时间，学会掌控节奏</span>
                <div className="timer-heading-title">
                  <h1>专注一会儿，也好好休息</h1>
                  <RuleSpeaker label="时间页面" text={TIMER_INTRO_VOICE} />
                </div>
                <p>
                  可以选专注，也能选平板、Switch、电视机，并支持两个孩子同步计时；时间数据真实留在数据库里。
                </p>
              </div>
              <div className="timer-mode-switcher">
                <nav className="child-quick-switch timer-child-switch" aria-label="选择计时孩子">
                  {data.children.map((c) => (
                    <button
                      type="button"
                      key={c.id}
                      aria-pressed={!timerSyncBoth && c.id === current.id}
                      onClick={() => {
                        setTimerSyncBoth(false);
                        setChildId(c.id);
                      }}
                    >
                      <ChildAvatar child={c} size={28} />
                      <span>{c.nickname}</span>
                    </button>
                  ))}
                  {data.children.length > 1 && (
                    <button
                      type="button"
                      aria-pressed={timerSyncBoth}
                      onClick={() => setTimerSyncBoth(true)}
                    >
                      <Users size={18} />
                      <span>两个孩子一起</span>
                    </button>
                  )}
                </nav>
                {data.children.length > 1 && (
                  <RuleSpeaker label="同步计时" text={DUAL_SYNC_HELP_VOICE} />
                )}
              </div>
            </div>
            <TimerView
              key={`${current.id}:${timerSyncBoth ? "both" : "single"}`}
              error={error}
              child={current}
              syncBoth={timerSyncBoth && data.children.length > 1}
              onSwitchSync={(nextBoth, targetChildId) => {
                setTimerSyncBoth(nextBoth);
                if (targetChildId) setChildId(targetChildId);
              }}
              parentUnlocked={!!parentToken}
              data={data}
              busy={busy}
              mutate={mutate}
            />
          </>
        )}
        {page === "history" && current && <ChildHistory key={current.id} data={data} child={current}
          onChild={setChildId} onBack={() => nav("child")} />}
        {page === "growth" && (
          <>
            <GrowthStatistics data={data} today={today} />
            <div className="children-grid growth-comparison">
              {data.children.map((c) => (
                <section className="growth-column" key={c.id}>
                  <div className="growth-child">
                    <ChildAvatar child={c} size={70} />
                    <div>
                      <h2>{c.nickname}</h2>
                      <p>和过去的自己比一比</p>
                    </div>
                  </div>
                  <GrowthCards data={data} child={c} today={today} />
                  <WeekCalendar data={data} child={c} today={today} />
                  <Trend data={data} child={c} today={today} days={30} />
                </section>
              ))}
            </div>
          </>
        )}
        {page === "rewards" && current && (
          <>
            <ChildQuickSwitch children={data.children} value={current.id} onChange={id=>selectChild(id,"rewards")}/>
            <div className="heading">
              <div>
                <span className="eyebrow">把努力变成温暖的约定</span>
                <h1>{copy.rewardHeading}</h1>
                <p>{data.switch_settings?.enabled?"设备时间奖励兑换后自动到账；Switch兑换只累加钱包余额，不会立即启动。活动奖励由家长确认。":"时间奖励兑换后自动到账；活动奖励由家长确认。"}</p>
              </div>

            </div>
            <div className="reward-banner">
              {theme === "minecraft" ? <MinecraftStar size={33} variant="diamond" /> : <Star size={33} fill="currentColor" />}
              <div>
                <h2>{balance(data, current.id)} 颗星星</h2>
                <p>{current.nickname}的可用星星 · 每一点努力都算数</p>
              </div>
            </div>
            <TimeWallet data={data} child={current} busy={busy} mutate={mutate} parentUnlocked={!!parentToken}/>
            <ChildStarRules key={current.id} data={data} child={current}/>
            <RewardShelf key={`reward-shelf:${current.id}`} rewards={data.rewards} childId={current.id} available={balance(data,current.id)} devices={data.devices} tvSettings={data.tv_settings} switchSettings={data.switch_settings} renderReward={(r) => {
                  const isPinned = pinnedWishId === r.id;
                  return (
                  <article className={`reward-card${isPinned ? " is-pinned-wish" : ""}`} key={r.id}>
                    <RewardArt reward={r} settings={data}/>
                    <div className="reward-title"><h3>{r.name}</h3><RuleSpeaker label={r.name} text={rewardExplanation(r,{tv:data.tv_settings?.device_id,switch:data.switch_settings?.enabled?data.switch_settings.device_id:null})}/></div>
                    {r.kind === "device_time" && <p>{Math.floor(Number(r.duration_seconds)/60)} 分钟 · 存入余额，准备好再用</p>}
                    <p>
                      {theme === "minecraft" ? <MinecraftStar size={15} /> : <Star size={15} fill="currentColor" />} {r.cost} 颗星星
                    </p>
                    <RewardStarProgress available={balance(data,current.id)} cost={r.cost}/>
                    <button
                      type="button"
                      className={`wish-pin-btn${isPinned ? " is-pinned" : ""}`}
                      onClick={() => {
                        const next = isPinned ? null : r.id;
                        setPinnedWishId(current.id, next);
                        setPinnedWishState(next);
                      }}
                    >
                      {isPinned ? "已设为小目标 ★" : "设为小目标"}
                    </button>
                    <button
                      disabled={busy}
                      aria-disabled={balance(data, current.id) < r.cost}
                      data-explainable={balance(data,current.id)<r.cost}
                      className="secondary"
                      onClick={() => {
                        if (balance(data, current.id) < r.cost) { speakChildFeedback("星星还不够，慢慢积累，不着急哦。"); return; }
                        const impact = redemptionSavingsImpact(data, current.id, today, r.cost);
                        if (r.kind === "device_time" && !impact.dropsTier) {
                          void mutate("redeem", { child_id: current.id, reward_id: r.id });
                          return;
                        }
                        speakChildFeedback(impact.dropsTier ? SAVINGS_DROP_WARNING_VOICE : "先看看需要多少星星，确认后再提交愿望哦。");
                        setModal({ kind: "redeem", item: r });
                      }}
                    >
                      {balance(data, current.id) < r.cost
                        ? "慢慢积累，不着急"
                        : "许下这个小愿望"}
                    </button>
                  </article>
                  );
                }}/>
            <section className="panel">
              <h2>我的愿望记录</h2>
              {data.redemptions.filter((r) => r.child_id === current.id)
                .length === 0 ? (
                <p className="muted">
                  还没有兑换记录，看看你想和家人一起做什么吧。
                </p>
              ) : (
                data.redemptions
                  .filter((r) => r.child_id === current.id)
                  .map((r) => (
                    <div className="history-row" key={r.id}>
                      <Gift size={18} />
                      <strong>
                        {redemptionName(r, data.rewards)}
                      </strong>
                      <span>
                        {r.cancelled_at ? "已撤销，星星已退回" : r.status === "pending"
                          ? "等待家长确认"
                          : r.status === "approved"
                            ? (r.kind === "device_time" && r.device_id === data.switch_settings?.device_id && data.switch_settings?.enabled ? "Switch余额已到账，不会自动启动" : r.kind === "device_time" && r.device_id === data.tv_settings?.device_id ? "时间已到账，准备好再开始观看" : r.kind === "device_time" ? "时间已到账，可用时段内再开始使用" : "已确认，一起安排时间")
                            : "这次暂未安排"}
                      </span>
                      <time dateTime={r.created_at}>{new Intl.DateTimeFormat("zh-CN", { timeZone: data.family.timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date(r.created_at))}</time>
                      {(r.status === "pending" || r.status === "approved") && !r.cancelled_at && <button className="text-button" disabled={busy} onClick={()=>void mutate("redeem_undo",{id:r.id,child_id:r.child_id})}>撤销兑换</button>}
                    </div>
                  ))
              )}
            </section>
          </>
        )}
        {page === "parent" && (
          <ParentPanel
            tab={parentTab} setTab={setParentTab}
            onPhotoSaved={refreshAfterPhoto}
            data={data}
            today={today}
            token={parentToken}
            busy={busy}
            mutate={mutate}
            edit={setModal}
            onLogout={() => void auth.signOut().catch((e) => setError(safeError(e)))}
            lock={() => void lockParent()}
          />
        )}
        <footer className="footer">
          {theme === "minecraft" ? <MinecraftGrassBlock size={16} /> : <Leaf size={15} />}
          <span className="footer-brand">{copy.footerBrand}</span>
          <span className="footer-sep" aria-hidden="true">·</span>
          <a
            className="footer-version footer-version-link"
            href={APP_GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            title="在 GitHub 打开成长小岛项目"
          >
            v{APP_VERSION}
          </a>
          <span className="footer-sep" aria-hidden="true">·</span>
          <span className="footer-motto">{copy.footerMotto}</span>
          <span className="footer-privacy">只记录必要信息 · 数据属于你的家庭</span>
        </footer>
      </main>
      <nav className="mobile-nav" aria-label="主要导航">
        {(
          [
            { p: "home", i: Home, t: copy.mobileHomeNav },
            { p: "timer", i: TimerIcon, t: copy.mobileTimerNav },
            { p: "growth", i: TrendingUp, t: copy.mobileGrowthNav },
            { p: "rewards", i: Gift, t: copy.mobileRewardsNav },
            { p: "penalties", i: ShieldCheck, t: copy.mobilePenaltiesNav },
            { p: "parent", i: Settings, t: copy.mobileParentNav },
          ] as const
        ).map((n) => (
          <button
            className={activeMobileNavPage === n.p ? "active" : ""}
            aria-current={activeMobileNavPage === n.p ? "page" : undefined}
            key={n.p}
            onClick={() => nav(n.p)}
          >
            <n.i size={20} />
            <span>{n.t}</span>
          </button>
        ))}
      </nav>
      {showUnlock && (
        <Dialog title="进入家长空间" close={() => { unlockVersion.current++; setShowUnlock(false); }}>
          <p>请输入现有家长密码。重要设置和奖励审核只由家长操作。</p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setUnlockError("");
              const generation = authGeneration.current;
              const attempt = ++unlockVersion.current;
              const pin = String(new FormData(e.currentTarget).get("pin"));
              try {
                const token = await rpc<string>("unlock_parent", {
                  p_password: pin,
                });
                if (generation !== authGeneration.current || attempt !== unlockVersion.current) {
                  if (token) await rpc("revoke_parent", {p_parent_token: token}).catch(() => {
                    if (generation === authGeneration.current) setError("取消解锁的服务端撤销尚未确认，请重新登录后再使用共用设备。");
                  });
                  return;
                }
                if (!token) throw new Error("invalid_pin");
                setParentToken(token);
                setParentUntil(Date.now() + 29 * 60000);
                setShowUnlock(false);
                setPage(unlockDestination.current);
                unlockDestination.current = "parent";
                setUnlockError("");
                setError("");
              } catch (e) {
                if (generation === authGeneration.current) setUnlockError(safeError(e));
              } finally {
                if (generation === authGeneration.current) setBusy(false);
              }
            }}
          >
            <Field label="家长密码">
              <input
                autoFocus
                type="password"
                name="pin"
                required
                maxLength={128}
                autoComplete="off"
              />
            </Field>
            <button className="primary" disabled={busy}>
              解锁家长空间 <Lock size={16} />
            </button>
          </form>
          <p className="small">
            解锁约 30 分钟后自动失效。孩子无需登录，请不要分享家长密码。
          </p>
          {unlockError && <p role="alert" className="error">{unlockError}</p>}
        </Dialog>
      )}
      {modal && (
        <Editor
          key={`${modal.kind}:${modal.item?.id || "new"}`}
          modal={modal}
          data={data}
          current={current}
          today={today}
          selectedDay={selectedDay}
          busy={busy}
          error={error}
          mutate={mutate}
          close={() => setModal(old => old === modal ? null : old)}
        />
      )}
      {page !== "parent" && current && <RedemptionUndoNotice data={data} childId={current.id} busy={busy} mutate={mutate}/>}
      {toast && (
        <div className="toast" role="status">
          {feedback && !feedback.pending ? <span className="feedback-buddy" aria-hidden="true"><Animal size={42}/></span> : <CheckCircle2 size={19} />}
          {toast}
        </div>
      )}
      {feedback && !feedback.pending && feedback.childId === current?.id && page === "child" && (
        <>
          <FlyingStars triggerKey={feedback.key} origin={checkinOriginRef.current} />
          <div className="celebration" aria-hidden="true">
            {theme === "minecraft" ? "⛏ ✦ 💎 ✦ ⛏" : "✦ ✧ ⭐ ✧ ✦"}
          </div>
        </>
      )}
    </div>
  );
}
function ChildDayHabitList({
  habits, day, ...listProps
}: React.ComponentProps<typeof SortableHabitList> & { day: string }) {
  const planned: Habit[] = [];
  const displayOnly: Habit[] = [];
  for (const habit of habits) {
    if (scheduled(habit, day)) planned.push(habit);
    else displayOnly.push(habit);
  }
  return (
    <>
      {(planned.length > 0 || displayOnly.length === 0) && (
        <SortableHabitList {...listProps} habits={planned} />
      )}
      {displayOnly.length > 0 && (
        <section className="habit-category-item occasional" aria-label="偶尔习惯 · 遇到再做">
          {!planned.some(h => habitCategory(h) === "occasional") && (
            <h3 className="habit-category-heading">偶尔习惯 · 遇到再做</h3>
          )}
          <div className="sortable-habit-group" role="list">
            {displayOnly.map(h => (
              <div key={h.id} className="task-row" role="listitem">
                <div className="task-icon" style={{ background: h.color + "18", color: h.color }}>
                  <HabitArt name={h.name} icon={habitIcon(h.icon)} />
                </div>
                <div className="task-text"><h3>{h.name}</h3></div>
                <span className="status-pill">当日未排打卡</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

function AuthShell({ children }: { children: React.ReactNode }) {
  const { theme, copy } = useTheme();
  return (
    <div className="auth-page">
      <div className="auth-visual">
        <a className="brand">
          <span className="brand-icon">
            {theme === "minecraft" ? <MinecraftGrassBlock size={22} /> : <Leaf />}
          </span>
          <div>
            {copy.brandName}<small>{copy.brandSub}</small>
          </div>
        </a>
        <h1>
          每一小步，
          <br />
          都闪闪发光。
        </h1>
        <p>
          两个独立的小岛，
          <br />
          一个温暖的家。
        </p>
        <Island />
        <span>不比较、不催促，一起慢慢长大。</span>
      </div>
      <div className="auth-card">{children}</div>
    </div>
  );
}
function Login() {
 const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const [mode,setMode]=useState<"login"|"register">("login");
 const [setup,setSetup]=useState<{configured:boolean;open:boolean}|null>(null);
 useEffect(()=>{fetch("/api/auth/setup",{cache:"no-store"}).then(async r=>{const v=await r.json().catch(()=>null);if(!r.ok||!v)throw Error();return v;}).then(setSetup).catch(()=>setMessage("暂时无法连接，请刷新重试。"));},[]);
 const first=setup && !setup.configured;
 const isRegister=!first && mode==="register";
 return <AuthShell>
 <span className="eyebrow">欢迎来到家庭小岛</span>
 <h1>{first?"设置你的家庭密码":isRegister?"受邀创建新家庭小岛":"进入你的家庭小岛"}</h1>
 <p>{first?"设置一次，以后只需输入密码。":isRegister?"填写好友家长发来的邀请码，创建独立隔离的家庭空间。":"家长登录后即可管理习惯与星星；朋友家庭请填写自己的家庭账号。"}</p>
 {!first&&<div className="parent-tabs" style={{marginBottom:14,gridTemplateColumns:"repeat(2, minmax(0, 1fr))"}}>
  <button type="button" className={mode==="login"?"active":""} onClick={()=>{setMode("login");setMessage("");}}>登录已有家庭</button>
  <button type="button" className={mode==="register"?"active":""} onClick={()=>{setMode("register");setMessage("");}}>使用邀请码创建家庭</button>
 </div>}
 {first&&!setup.open?<div className="notice">首次设置入口暂未开放，请联系管理员开启。</div>:
 isRegister?<form onSubmit={async e=>{e.preventDefault();if(busy)return;setBusy(true);setMessage("");const f=new FormData(e.currentTarget);
 try{
  const {error}=await auth.registerWithInvite({
   inviteCode:String(f.get("inviteCode")||"").trim(),
   account:String(f.get("account")||"").trim(),
   familyName:String(f.get("familyName")||"").trim(),
   childNickname:String(f.get("childNickname")||"").trim(),
   password:String(f.get("password")||""),
   confirmation:String(f.get("confirmation")||""),
  });
  if(error)throw error;
 }catch(e){setMessage(safeError(e));}finally{setBusy(false);}}}>
  <Field label="邀请码"><input type="text" name="inviteCode" required maxLength={32} placeholder="如 ISLAND-XXXX-XXXX"/></Field>
  <Field label="家庭账号"><input type="text" name="account" required maxLength={64} autoComplete="username" placeholder="3–32 位字母/数字或邮箱"/></Field>
  <Field label="家庭名称"><input type="text" name="familyName" required maxLength={40} placeholder="如 小宇家的成长小岛"/></Field>
  <Field label="第一位孩子昵称"><input type="text" name="childNickname" required maxLength={20} placeholder="如 小宇"/></Field>
  <Field label="登录密码（至少 6 位）"><input type="password" name="password" required minLength={6} maxLength={128} autoComplete="new-password"/></Field>
  <Field label="确认密码"><input type="password" name="confirmation" required minLength={6} maxLength={128} autoComplete="new-password"/></Field>
  <button className="primary" disabled={busy}>{busy?"正在创建…":"验证邀请码并创建小岛"}<ArrowRight size={18}/></button>
 </form>:
 <form onSubmit={async e=>{e.preventDefault();if(busy)return;setBusy(true);setMessage("");const f=new FormData(e.currentTarget);
 try{const password=String(f.get("password"));const account=String(f.get("account")||"").trim();if(first)await auth.setup(password,String(f.get("confirmation")));else {const {error}=await auth.signInWithPassword({...(account?{account}:{}),password});if(error)throw error;}}
 catch(e){setMessage(safeError(e));}finally{setBusy(false);}}}>
 {!first&&<Field label="家庭账号（本家主账号可留空）"><input type="text" name="account" maxLength={254} autoComplete="username" placeholder="朋友家庭请填写账号；本家可留空"/></Field>}
 <Field label={first?"设置密码":"家庭密码"}><input type="password" name="password" required maxLength={128} autoComplete={first?"new-password":"current-password"} placeholder="输入你自己的密码"/></Field>
 {first&&<Field label="再输入一次"><input type="password" name="confirmation" required maxLength={128} autoComplete="new-password"/></Field>}
 <button className="primary" disabled={busy||!setup}>{busy?"正在连接…":first?"设置并进入小岛":"进入成长小岛"}<ArrowRight size={18}/></button>
 </form>}
 {message&&<div role="status" className="notice">{message}</div>}
 <p className="small">{isRegister?"每个邀请码仅限受邀家庭注册，数据、星星与硬件设备完全独立隔离。":"不需要公开个人隐私信息。请勿使用其他重要账号的密码。"}</p>
 <p className="auth-foot"><ShieldCheck size={16}/>只使用孩子昵称，不需要生日、学校或照片。</p>
 </AuthShell>;
}
function PasswordSettings(){
 const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
 return <section><h3>修改家长密码</h3><form onSubmit={async e=>{
 e.preventDefault();if(busy)return;setBusy(true);setMessage("");const form=e.currentTarget,f=new FormData(form);
 try{await auth.changePassword(String(f.get("current")),String(f.get("password")),String(f.get("confirmation")));form.reset();setMessage("密码已修改，所有设备需要重新解锁家长模式。");}
 catch(e){setMessage(safeError(e));}finally{setBusy(false);}
 }}>
 <Field label="当前密码"><input type="password" name="current" required maxLength={128} autoComplete="current-password"/></Field>
 <Field label="新密码"><input type="password" name="password" required maxLength={128} autoComplete="new-password"/></Field>
 <Field label="再输入一次新密码"><input type="password" name="confirmation" required maxLength={128} autoComplete="new-password"/></Field>
 <button className="secondary" disabled={busy}>{busy?"正在保存…":"保存新密码"}</button>
 </form>{message&&<p role="status">{message}</p>}</section>;
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}
function Dialog({
  title,
  children,
  close,
}: {
  title: string;
  children: React.ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
  }, []);
  return (
    <dialog ref={ref} onCancel={close} className="dialog" aria-labelledby={titleId}>
      <div className="dialog-heading">
        <h2 id={titleId}>{title}</h2>
        <button aria-label="关闭" className="icon-button" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
function SectionTitle({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="section-title">
      <h2>{title}</h2>
      <p>{sub}</p>
    </div>
  );
}
function ChildSelect({
  children,
  value,
  onChange,
}: {
  children: Child[];
  value: string;
  onChange: (s: string) => void;
}) {
  return <ChildQuickSwitch children={children} value={value} onChange={onChange}/>;
}

function ChildCard({
  child: c,
  data,
  today,
  onClick,
}: {
  child: Child;
  data: Dashboard;
  today: string;
  onClick: () => void;
}) {
  const { theme, copy } = useTheme();
  const p = progress(data, c.id, today);
  const earnedVisible = ledgerVisibleForChild(data.ledger_read_scope, c.id);
  const earnedToday = effectiveEarnedStarDays(data, c.id, today, 1)[0].amount;
  return (
    <button
      onClick={onClick}
      className="child-card"
      style={{ "--child-color": c.color } as React.CSSProperties}
    >
      <div className="child-card-top">
        <ChildAvatar child={c} size={92} />
        <div>
          <span className="small-label">{copy.childCardSub}</span>
          <h2>
            {c.nickname}
            <span className="level-badge">{copy.childBadgeLabel}</span>
          </h2>
          <p>{copy.childSlogan}</p>
        </div>
        <ArrowRight className="card-arrow" size={22} />
      </div>
      <div className="child-today-earned" title={earnedVisible?"按家庭时区统计今天实际到账且未撤销的收获；含今天批准的历史补卡，不含待审批、兑换消费或退款。":"这个孩子的星星账目当前没有读取权限，所以不显示数字；不要把看不到当成 0 颗星。"} aria-label={earnedVisible?`${c.nickname}今日收获 ${earnedToday} 颗星`:`${c.nickname}今日收获暂不可见`}>{theme === "minecraft" ? <MinecraftStar size={22} /> : <Star fill="currentColor" size={22} aria-hidden="true"/>}<span className="child-earned-copy"><span>今日收获</span><span className="child-earned-amount">{earnedVisible?<><strong>{earnedToday}</strong> 颗星</>:<><strong className="child-earned-unknown">—</strong><span className="child-earned-unknown-note">解锁后可见</span></>}</span></span></div>
      <div className="child-progress">
        <span>{p.rest ? "今天是休息日" : p.total ? "今日日常目标" : "今天没有日常目标"}</span>
        <strong>{p.rest ? "🌿" : `${p.done} / ${p.total}`}</strong>
      </div>
      <div className="progress-track">
        <i style={{ width: p.rate + "%", background: c.color }} />
      </div>
      <div className="child-card-footer">
        <span>
          {theme === "minecraft" ? <MinecraftStar size={16} /> : <Star fill="currentColor" size={16} />}
          {balance(data, c.id)} 颗可用星星
        </span>
        <span className="enter-link">
          {copy.childEnterLabel} <ArrowRight size={15} />
        </span>
      </div>
      <div className="mini-week">
        {Array.from({ length: 7 }, (_, i) => offsetDay(today, i - 6)).map(
          (d) => {
            const p = progress(data, c.id, d);
            return (
              <div key={d}>
                <small>{dayNames[weekday(d)]}</small>
                <span className={p.rest ? "rest" : approvedActivityCount(data,c.id,d) ? "lit" : ""}>
                  {p.rest ? (
                    "🌿"
                  ) : approvedActivityCount(data,c.id,d) ? (
                    <Check size={13} />
                  ) : (
                    <span className="dot" />
                  )}
                </span>
              </div>
            );
          },
        )}
      </div>
    </button>
  );
}
function DatePicker({
  value,
  today,
  onChange,
}: {
  value: string;
  today: string;
  onChange: (s: string) => void;
}) {
  const [dateError, setDateError] = useState("");
  const errorId = useId();
  const change = (next: string) => {
    if (!validRecordDate(next, today)) {
      setDateError("请选择有效的日期，不能晚于家庭今天的日期。");
      return;
    }
    setDateError("");
    onChange(next);
  };
  return (
    <div>
      <div className="date-picker">
        <button aria-label="前一天" onClick={() => change(offsetDay(value, -1))}>
          <ChevronLeft size={16} />
        </button>
        <input
          aria-label="记录日期"
          type="date"
          value={value}
          max={today}
          aria-invalid={!!dateError}
          aria-describedby={dateError ? errorId : undefined}
          onChange={(e) => change(e.target.value)}
        />
        <button aria-label="后一天" aria-disabled={value >= today} data-explainable={value >= today} onClick={() => {if(value>=today){speakChildFeedback("已经是今天啦，明天的记录明天再来看看。");return;}change(offsetDay(value,1));}}>
          <ChevronRight size={16} />
        </button>
      </div>
      {dateError && <p id={errorId} className="small error" role="alert" style={{maxWidth: "22em"}}>{dateError}</p>}
    </div>
  );
}
function WeekCalendar({
  data,
  child,
  today,
}: {
  data: Dashboard;
  child: Child;
  today: string;
}) {
  return (
    <section className="panel calendar-panel">
      <div className="panel-heading">
        <h3>最近一周</h3>
        <CalendarDays size={19} />
      </div>
      <div className="week-calendar">
        {Array.from({ length: 7 }, (_, i) => offsetDay(today, i - 6)).map(
          (d) => {
            const p = progress(data, child.id, d);
            return (
              <div key={d}>
                <small>{dayNames[weekday(d)]}</small>
                <span
                  title={`${d} · 已打卡 ${approvedActivityCount(data,child.id,d)} 次 · 日常 ${p.done}/${p.total}`}
                  className={`${p.rest ? "rest" : approvedActivityCount(data,child.id,d) ? "lit" : ""} ${d === today ? "today" : ""}`}
                >
                  {p.rest ? (
                    "🌿"
                  ) : approvedActivityCount(data,child.id,d) ? (
                    <Check size={18} />
                  ) : (
                    Number(d.slice(-2))
                  )}
                </span>
              </div>
            );
          },
        )}
      </div>
      <p className="small">有尝试的日子会点亮，休息日不算失败。</p>
    </section>
  );
}
function GrowthCards({
  data,
  child,
  today,
}: {
  data: Dashboard;
  child: Child;
  today: string;
}) {
  const days = Array.from({ length: 7 }, (_, i) => offsetDay(today, -i));
  const ps = days.map((d) => progress(data, child.id, d));
  const total = ps.reduce((a, p) => a + p.total, 0),
    done = ps.reduce((a, p) => a + p.done, 0);
  const sessions = data.timers.filter(
    (t) =>
      t.child_id === child.id &&
      t.ended_at &&
      days.includes(localDay(data.family.timezone, new Date(t.ended_at))),
  );
  return (
    <div className="stat-grid">
      <div className="stat-card">
        <span>
          <CheckCircle2 size={17} />近 7 天完成率
        </span>
        <strong>
          {total ? Math.round((done / total) * 100) : "—"}
          {total>0&&<small>%</small>}
        </strong>
        <p>{total?"按自己的日常目标计算":"这段时间没有日常目标"}</p>
      </div>
      <div className="stat-card">
        <span>
          <TimerIcon size={17} />
          专注小积累
        </span>
        <strong>
          {Math.floor(
            sessions
              .filter((t) => t.kind === "focus")
              .reduce((s, t) => s + Number(t.actual_seconds || 0), 0) / 60,
          )}
          <small>分钟</small>
        </strong>
        <p>每一小段努力都算数</p>
      </div>
      <div className="stat-card">
        <span>
          <Gamepad2 size={17} />
          游戏守约
        </span>
        <strong>
          {
            sessions.filter(
              (t) =>
                t.kind === "game" &&
                (t.on_time === true || t.status === "completed"),
            ).length
          }
          <small>次</small>
        </strong>
        <p>如实记录，不扣已有星星</p>
      </div>
    </div>
  );
}
function Trend({data,child,today,days}:{data:Dashboard;child:Child;today:string;days:number}) {return <><SavingsVaultCard data={data} child={child} today={today} compact/><EarnedStarsTrend data={data} child={child} today={today} days={days}/><BalanceStarsTrend data={data} child={child} today={today} days={days}/><BadgeWall data={data} child={child} today={today} allowCelebration={false}/></>;}
function PlayActivityIcon({ type }: { type: PlayActivityType }) {
  if (type === "tablet") return <Tablet size={18} />;
  if (type === "tv") return <Tv size={18} />;
  return <Gamepad2 size={18} />;
}

function TimerView({
  error,
  child,
  syncBoth = false,
  onSwitchSync,
  parentUnlocked = false,
  data,
  busy,
  mutate,
}: {
  error: string;
  child: Child;
  syncBoth?: boolean;
  onSwitchSync?: (nextBoth: boolean, targetChildId?: string) => void;
  parentUnlocked?: boolean;
  data: Dashboard;
  busy: boolean;
  mutate: (a: string, p: Record<string, unknown>) => Promise<any>;
}) {
  const rates = resolvedPlayRates(data);
  const [kind, setKind] = useState<"focus" | "game">("focus");
  const [activityType, setActivityType] = useState<PlayActivityType>("tablet");
  const [focusMinutes, setFocusMinutes] = useState("5");
  const [gameMinutes, setGameMinutes] = useState(() => {
    const initial = rates.find((r) => r.activity_type === "tablet") || rates[0];
    return String(initial?.default_minutes || 45);
  });
  const [minuteError, setMinuteError] = useState("");
  const [selectedSwitchBindingId, setSelectedSwitchBindingId] = useState("");
  const [now, setNow] = useState<number | null>(() => serverClock.now());
  const [finishTargets, setFinishTargets] = useState<Timer[] | null>(null);
  const [openBackfill, setOpenBackfill] = useState(false);

  const selectedRate = rates.find((r) => r.activity_type === activityType) || rates[0];
  const enabledSwitchConsoles = (data.switch_consoles || []).filter((c) => c.enabled);
  const selectedSwitchConsole =
    enabledSwitchConsoles.find((c) => c.binding_id === selectedSwitchBindingId) ||
    enabledSwitchConsoles.find((c) => c.online) ||
    enabledSwitchConsoles[0] ||
    null;
  const targetChildren = syncBoth && data.children.length > 1 ? data.children : [child];
  const liveFor = (cid: string) =>
    data.timers.find(
      (t) => t.child_id === cid && (t.status === "running" || t.status === "paused"),
    ) || null;
  const activeTimers = targetChildren.map((c) => liveFor(c.id)).filter((t): t is Timer => Boolean(t));
  const live = activeTimers[0] || null;
  const anyLive = activeTimers.length > 0;
  const otherChild = !syncBoth ? data.children.find((c) => c.id !== child.id) || null : null;
  const otherLive = otherChild ? liveFor(otherChild.id) : null;
  const currentKind = live?.kind || kind;
  const switchModeActive = currentKind === "game" && activityType === "switch" && Boolean(selectedSwitchConsole);
  const switchDeviceId = selectedSwitchConsole?.device_id || data.switch_settings?.device_id || "";
  const activeSwitchSession =
    switchModeActive && selectedSwitchConsole && switchDeviceId
      ? switchActiveSessionForBinding(data.switch_sessions || [], switchDeviceId, selectedSwitchConsole.binding_id)
      : null;
  const switchSessionMine = Boolean(activeSwitchSession && !activeSwitchSession.parent_free && activeSwitchSession.child_id === child.id);
  const switchView =
    switchModeActive && selectedSwitchConsole
      ? switchSessionView(activeSwitchSession, selectedSwitchConsole.status || null, now, typeof navigator === "undefined" ? true : navigator.onLine)
      : null;
  const switchChildHint =
    switchModeActive && selectedSwitchConsole
      ? switchChildStatusHint({
          online: selectedSwitchConsole.online,
          reason: selectedSwitchConsole.status?.snapshot?.reason,
          nativeVerified: selectedSwitchConsole.status?.snapshot?.native_verified,
          nativeError: selectedSwitchConsole.status?.snapshot?.native_read_result,
          temporaryOverride: selectedSwitchConsole.status?.snapshot?.native_temporary_override,
          lastResult: activeSwitchSession?.last_result,
        })
      : "";
  const minutes = currentKind === "focus" ? focusMinutes : gameMinutes;
  const setMinutes = (next: string) => {
    setMinuteError("");
    if (currentKind === "focus") setFocusMinutes(next);
    else setGameMinutes(next);
  };

  useEffect(() => {
    let active = true;
    const tick = () => { if (active) setNow(serverClock.now()); };
    const sync = async () => { try { await synchronizeServerClock(); } catch {} finally { tick(); } };
    const resume = () => {
      if (document.visibilityState === "hidden") return;
      serverClock.invalidate(); tick(); void sync();
    };
    tick(); void sync();
    const id = setInterval(tick, 250);
    const calibration = setInterval(() => { if (document.visibilityState !== "hidden") void sync(); }, 30000);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", resume);
    window.addEventListener("focus", resume);
    return () => { active = false; clearInterval(id); clearInterval(calibration); document.removeEventListener("visibilitychange", resume); window.removeEventListener("pageshow", resume); window.removeEventListener("focus", resume); };
  }, []);

  const clockNow = serverClock.now();
  const calibrated = clockNow !== null || activeTimers.every((t) => t.status === "paused");
  const singleSeconds = live ? elapsed(live, clockNow ?? now ?? Date.parse(live.started_at)) : 0;
  const parsedRequestedSeconds =
    currentKind === "focus"
      ? focusDurationSeconds(focusMinutes) ?? 0
      : playDurationSeconds(gameMinutes) ?? 0;
  const target = live?.target_seconds || parsedRequestedSeconds;
  const remaining = Math.max(0, target - singleSeconds);
  const complete = Boolean(live && (clockNow !== null || live.status === "paused") && remaining === 0);

  const canExtendChildSwitch = Boolean(
    !syncBoth &&
      switchModeActive &&
      switchSessionMine &&
      activeSwitchSession?.state === "active" &&
      !switchView?.pending,
  );
  const switchSessionOccupied = Boolean(
    !syncBoth &&
      switchModeActive &&
      activeSwitchSession &&
      !canExtendChildSwitch,
  );
  const switchMaxAddSeconds = canExtendChildSwitch && activeSwitchSession
    ? Math.max(0, 10800 - Number(activeSwitchSession.granted_seconds || 0))
    : 10800;
  const switchExtendExceedsCap = Boolean(canExtendChildSwitch && parsedRequestedSeconds > switchMaxAddSeconds);
  const timerScheduleDeviceId =
    currentKind === "game" && activityType !== "tv"
      ? selectedRate.device_id || (activityType === "switch" ? switchDeviceId : "")
      : "";
  const timerScheduleDevice = timerScheduleDeviceId
    ? (data.devices || []).find((d) => d.id === timerScheduleDeviceId) || null
    : null;
  const timerScheduleReason = timerScheduleDevice
    ? deviceScheduleReason(timerScheduleDevice, data.family.timezone, now)
    : "";
  const timerWindowRemaining = timerScheduleDevice
    ? deviceScheduleWindowRemainingSeconds(timerScheduleDevice, data.family.timezone, now)
    : null;
  const currentHostRemaining = canExtendChildSwitch && activeSwitchSession
    ? switchView?.remaining_seconds ??
      Math.max(0, Number(activeSwitchSession.granted_seconds || 0) - Number(activeSwitchSession.consumed_seconds || 0))
    : 0;
  const timerExceedsScheduleWindow = Boolean(
    timerScheduleDevice?.schedule_enabled &&
      !timerScheduleReason &&
      timerWindowRemaining !== null &&
      parsedRequestedSeconds > 0 &&
      (canExtendChildSwitch
        ? currentHostRemaining + parsedRequestedSeconds > timerWindowRemaining
        : parsedRequestedSeconds > timerWindowRemaining),
  );
  const timerScheduleBlockMessage =
    timerScheduleReason ||
    (timerExceedsScheduleWindow
      ? `当前允许时段还剩约 ${Math.max(1, Math.floor((timerWindowRemaining || 0) / 60))} 分钟，本次时长超过允许时段，请缩短后再开始。`
      : switchExtendExceedsCap
        ? `本次会话最多还可追加 ${Math.floor(switchMaxAddSeconds / 60)} 分钟（单次累计上限 3 小时）。`
        : "");

  const autoFinishRef = useRef(new Set<string>());
  const nextAutoAttemptRef = useRef<Record<string, number>>({});
  useEffect(() => {
    if (busy) return;
    for (const tm of activeTimers) {
      if (tm.kind !== "focus" || tm.status !== "running") continue;
      const secs = elapsed(tm, clockNow ?? now ?? Date.parse(tm.started_at));
      if (clockNow === null || secs < tm.target_seconds) continue;
      if (autoFinishRef.current.has(tm.id)) continue;
      if (performance.now() < (nextAutoAttemptRef.current[tm.id] || 0)) continue;
      autoFinishRef.current.add(tm.id);
      nextAutoAttemptRef.current[tm.id] = performance.now() + 2000;
      void synchronizeServerClock().then(async (confirmed) => {
        if (confirmed === null || elapsed(tm, confirmed) < tm.target_seconds) {
          autoFinishRef.current.delete(tm.id);
          return;
        }
        const result = await mutate("timer_finish", { id: tm.id });
        if (!result) autoFinishRef.current.delete(tm.id);
      }).catch(() => { autoFinishRef.current.delete(tm.id); });
    }
  }, [activeTimers, clockNow, now, busy, mutate]);

  const maxMins = currentKind === "focus" ? 120 : 180;
  const stepDuration = (delta: number) => {
    const cur = Math.max(1, Math.min(maxMins, Number(minutes) || 0));
    const next = cur <= 1 && delta > 0 && delta === 5 ? 5 : Math.max(1, Math.min(maxMins, cur + delta));
    setMinutes(String(next));
  };

  const previews =
    currentKind === "game" && parsedRequestedSeconds > 0
      ? targetChildren.map((c) => ({
          child: c,
          preview: previewChildPlayCharge(data, c.id, parsedRequestedSeconds, selectedRate),
        }))
      : [];
  const allAffordable = previews.length > 0 && previews.every((p) => p.preview.affordable);
  const blockedOtherRunning = targetChildren.some((c) => liveFor(c.id));
  const selectionSpeech = describePlaySelectionSpeech({
    kind: currentKind,
    minutes: Math.round(parsedRequestedSeconds / 60) || Number(minutes) || 5,
    activityLabel: selectedRate.label,
    previews: previews.map((p) => ({ nickname: p.child.nickname, preview: p.preview })),
  });

  const targetIds = new Set(targetChildren.map((c) => c.id));
  const recentItems = newestFirst(
    [
      ...data.timers
        .filter((t) => targetIds.has(t.child_id) && t.ended_at)
        .map((t) => ({ kind: "timer" as const, id: t.id, at: t.started_at, timer: t })),
      ...(data.time_backfill_requests || [])
        .filter((b) => targetIds.has(b.child_id) && b.status === "approved")
        .map((b) => ({ kind: "backfill" as const, id: b.id, at: b.created_at, backfill: b })),
    ],
    (x) => x.at,
  ).slice(0, 10);

  const renderLiveCard = (c: Child, tm: Timer | null) => {
    const cCalibrated = clockNow !== null || tm?.status === "paused";
    const cElapsed = tm ? elapsed(tm, clockNow ?? now ?? Date.parse(tm.started_at)) : 0;
    const cTarget = tm?.target_seconds || 0;
    const cRem = Math.max(0, cTarget - cElapsed);
    const cDone = Boolean(tm && cCalibrated && cRem === 0);
    const invUsedMin = tm ? Math.floor(Number(tm.inventory_seconds_used || 0) / 60) : 0;
    const starsCharged = tm ? Number(tm.stars_charged || 0) : 0;
    return (
      <article className="dual-timer-card" key={c.id}>
        <div className="dual-timer-card-head">
          <ChildAvatar child={c} size={30} />
          <span>{c.nickname}</span>
          <span className="pill">{tm ? timerActivityTitle(tm) : "未在计时"}</span>
        </div>
        {tm ? (
          <>
            <div
              className="timer-ring"
              style={
                {
                  "--progress": `${cTarget > 0 ? Math.min(100, (cElapsed / cTarget) * 100) : 0}%`,
                } as React.CSSProperties
              }
            >
              <div>
                <span className="timer-number" role="timer" aria-label={`${c.nickname}剩余时间`}>
                  {!cCalibrated ? "校准中" : formatDuration(cRem)}
                </span>
                <span>
                  {!cCalibrated
                    ? "正在同步服务器时间"
                    : tm.status === "paused"
                      ? "暂停一下，也没关系"
                      : cDone
                        ? tm.kind === "game"
                          ? "时间到啦，记得主动结束"
                          : "这一小段完成啦！"
                        : tm.kind === "game"
                          ? "自己定好的时间，开心也要守约"
                          : "只做眼前这一件小事"}
                </span>
              </div>
            </div>
            {tm.kind === "game" && (
              <p className="small">
                {invUsedMin > 0 ? `已扣库存 ${invUsedMin} 分钟` : ""}
                {invUsedMin > 0 && starsCharged > 0 ? " + " : ""}
                {starsCharged > 0 ? `已扣 ${starsCharged} 颗星` : invUsedMin === 0 ? "按约定计时中" : ""}
              </p>
            )}
            <div className="button-row">
              {tm.kind === "focus" && (
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() =>
                    mutate(tm.status === "paused" ? "timer_resume" : "timer_pause", { id: tm.id })
                  }
                >
                  {tm.status === "paused" ? <Play size={16} /> : <Pause size={16} />}{" "}
                  {tm.status === "paused" ? "继续" : "暂停"}
                </button>
              )}
              <button
                className="primary"
                disabled={busy}
                onClick={() =>
                  tm.kind === "game"
                    ? setFinishTargets([tm])
                    : mutate("timer_finish", { id: tm.id })
                }
              >
                <Square size={16} />
                {cDone ? "完成记录" : "结束并记录"}
              </button>
            </div>
          </>
        ) : (
          <p className="muted">这位孩子当前没有运行中的计时；可以在其他孩子完成后再统一开始。</p>
        )}
      </article>
    );
  };

  return (
    <>
      <div className="timer-layout">
        <section className={`timer-card ${currentKind}`}>
          <div className="timer-tab-bar">
            <div className="segmented timer-tabs">
              <button
                className={currentKind === "focus" ? "active" : ""}
                aria-disabled={anyLive}
                data-explainable={anyLive}
                onClick={() => {
                  if (anyLive) {
                    speakChildFeedback("还有一段计时在进行，结束后再切换吧。");
                    return;
                  }
                  setKind("focus");
                  setMinuteError("");
                }}
              >
                <BookOpen size={18} />
                专注一会儿
              </button>
              <button
                className={currentKind === "game" ? "active" : ""}
                aria-disabled={anyLive}
                data-explainable={anyLive}
                onClick={() => {
                  if (anyLive) {
                    speakChildFeedback("还有一段计时在进行，结束后再切换吧。");
                    return;
                  }
                  setKind("game");
                  setMinuteError("");
                }}
              >
                <Gamepad2 size={18} />
                游戏约定
              </button>
            </div>
            <RuleSpeaker
              label={currentKind === "focus" ? "专注约定" : "娱乐约定"}
              text={currentKind === "focus" ? FOCUS_MODE_HELP_VOICE : PLAY_MODE_HELP_VOICE}
            />
          </div>

          {!syncBoth && otherLive && (
            <div className="dual-live-banner" role="status">
              <span>
                {otherChild?.nickname} 也在{timerActivityTitle(otherLive)}中（已设{" "}
                {Math.round(otherLive.target_seconds / 60)} 分钟）
              </span>
              {onSwitchSync && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => onSwitchSync(true)}
                >
                  切换到两个孩子同屏
                </button>
              )}
            </div>
          )}

          <p className="eyebrow">
            {syncBoth
              ? "两位孩子一起 · "
              : `${child.nickname}的`}
            {currentKind === "focus" ? "小小专注时光" : `${selectedRate.label}自主约定`}
          </p>

          {anyLive && syncBoth ? (
            <>
              <div className="dual-timer-grid">
                {targetChildren.map((c) => renderLiveCard(c, liveFor(c.id)))}
              </div>
              {activeTimers.length > 1 && (
                <div className="dual-batch-bar">
                  <button
                    type="button"
                    className="primary"
                    disabled={busy}
                    onClick={() => {
                      if (activeTimers.some((t) => t.kind === "game")) {
                        setFinishTargets(activeTimers);
                      } else {
                        void mutate("play_timer_finish_batch", {
                          ids: activeTimers.map((t) => t.id),
                          kept_agreement: true,
                        });
                      }
                    }}
                  >
                    <Square size={17} /> 同时结束两位孩子
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <div
                className="timer-ring"
                style={
                  {
                    "--progress": `${target > 0 ? Math.min(100, (singleSeconds / target) * 100) : 0}%`,
                  } as React.CSSProperties
                }
              >
                <div>
                  <span className="timer-number" role="timer" aria-label="剩余时间">
                    {live && !calibrated ? "校准中" : formatDuration(remaining)}
                  </span>
                  <span>
                    {live && !calibrated
                      ? "计时记录已保存，正在同步服务器时间"
                      : live?.status === "paused"
                        ? "暂停一下，也没关系"
                        : complete
                          ? currentKind === "game"
                            ? "请保存进度，主动结束"
                            : "这一小段，你做到了！"
                          : currentKind === "game"
                            ? live
                              ? `${timerActivityTitle(live)}进行中 · 自己守约`
                              : "自己定好几分钟，玩得开心也守约"
                            : "只做眼前这一件小事"}
                  </span>
                </div>
              </div>

              {!anyLive && currentKind === "game" && (
                <div className="play-activity-grid" role="group" aria-label="选择娱乐项目">
                  {rates.map((rate) => (
                    <button
                      type="button"
                      key={rate.activity_type}
                      className={activityType === rate.activity_type ? "selected" : ""}
                      aria-pressed={activityType === rate.activity_type}
                      disabled={busy}
                      onClick={() => {
                        setActivityType(rate.activity_type);
                        setGameMinutes(String(rate.default_minutes));
                        setMinuteError("");
                      }}
                    >
                      <PlayActivityIcon type={rate.activity_type} />
                      <span>{rate.label}</span>
                      <small>{formatPlayRate(rate)}</small>
                    </button>
                  ))}
                </div>
              )}

              {!anyLive && switchModeActive && selectedSwitchConsole && (
                <div className="play-switch-console-box">
                  <span className="play-switch-console-label">选择Switch主机（可同时分别解锁）</span>
                  <div className="play-switch-console-bar" role="group" aria-label="选择Switch主机">
                    {enabledSwitchConsoles.map((sc) => {
                      const isSelected = sc.binding_id === selectedSwitchConsole.binding_id;
                      const scSession = switchActiveSessionForBinding(data.switch_sessions || [], sc.device_id || switchDeviceId, sc.binding_id);
                      const scBadge = scSession
                        ? scSession.parent_free
                          ? "家长放行"
                          : scSession.pending || scSession.state === "pending"
                            ? "发送中"
                            : scSession.child_id === child.id
                              ? "使用中"
                              : `${data.children.find((c) => c.id === scSession.child_id)?.nickname || "占用"}中`
                        : sc.online
                          ? "在线"
                          : "离线 · 可排队";
                      return (
                        <button
                          type="button"
                          key={sc.binding_id}
                          className={`play-switch-console-btn${isSelected ? " selected" : ""}`}
                          aria-pressed={isSelected}
                          disabled={busy}
                          onClick={() => {
                            setSelectedSwitchBindingId(sc.binding_id);
                            setMinuteError("");
                          }}
                        >
                          <span>{sc.label}</span>
                          <small className={sc.online ? "is-online" : "is-offline"}>{scBadge}</small>
                        </button>
                      );
                    })}
                  </div>
                  {syncBoth ? (
                    <p className="small play-switch-hint">
                      双人同屏仅开网页计时；解锁主机请切回单个孩子。
                    </p>
                  ) : activeSwitchSession ? (
                    <div className="play-switch-live-card" role="status">
                      <strong>
                        {selectedSwitchConsole.label} ·{" "}
                        {activeSwitchSession.parent_free
                          ? "家长放行中"
                          : switchSessionMine
                            ? switchView?.pending
                              ? "正在连接主机…（2 分钟没连上自动退回）"
                              : "解锁使用中"
                            : `${data.children.find((c) => c.id === activeSwitchSession.child_id)?.nickname || "另一位孩子"}正在玩`}
                      </strong>
                      {!switchView?.pending && switchView?.remaining_seconds !== null && switchView?.remaining_seconds !== undefined && (
                        <span className="small">主机剩余：{formatDuration(switchView.remaining_seconds)}</span>
                      )}
                      {switchChildHint && (
                        <span className="small">{switchChildHint}</span>
                      )}
                      {switchSessionMine && (
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={() => void mutate("device_time_stop", { id: activeSwitchSession.id })}
                        >
                          <Square size={15} /> {switchView?.pending ? "取消等待并退回" : "结束并退回"}
                        </button>
                      )}
                    </div>
                  ) : switchChildHint ? (
                    <p className="small play-switch-hint">{switchChildHint}</p>
                  ) : null}
                </div>
              )}

              {!anyLive && (
                <div className="duration-options">
                  {(currentKind === "focus" ? [5, 8, 10, 12, 15] : PLAY_DURATION_PRESETS).map((n) => (
                    <button
                      type="button"
                      className={minutes === String(n) ? "selected" : ""}
                      onClick={() => setMinutes(String(n))}
                      key={n}
                    >
                      {n} 分钟
                    </button>
                  ))}
                  <div className="duration-stepper">
                    <button
                      type="button"
                      className="duration-step-btn"
                      aria-label="减少5分钟"
                      onClick={() => stepDuration(-5)}
                    >
                      <Minus size={14} />5分
                    </button>
                    <label>
                      自定{" "}
                      <input
                        aria-label={currentKind === "focus" ? "自定义专注分钟" : "自定义约定分钟"}
                        type="number"
                        min="1"
                        max={maxMins}
                        step="1"
                        value={minutes}
                        aria-invalid={!!minuteError}
                        aria-describedby={minuteError ? "focus-minute-error" : undefined}
                        onChange={(e) => setMinutes(e.target.value)}
                      />{" "}
                      分钟
                    </label>
                    <button
                      type="button"
                      className="duration-step-btn"
                      aria-label="增加5分钟"
                      onClick={() => stepDuration(5)}
                    >
                      <Plus size={14} />5分
                    </button>
                  </div>
                </div>
              )}

              {!anyLive && minuteError && (
                <p id="focus-minute-error" className="error" role="alert">
                  {minuteError}
                </p>
              )}

              {!anyLive && currentKind === "game" && previews.length > 0 && (
                <div className="play-charge-section">
                  <div className="play-charge-section-head">
                    <span>开始后将按以下方式扣减：</span>
                    <RuleSpeaker label="当前方案" text={selectionSpeech} />
                  </div>
                  <div className={`play-charge-grid${previews.length > 1 ? " is-dual" : ""}`}>
                    {previews.map(({ child: itemChild, preview }) => (
                      <PlayChargeSummaryCard
                        key={itemChild.id}
                        child={itemChild}
                        deviceLabel={selectedRate.label}
                        preview={preview}
                      />
                    ))}
                  </div>
                </div>
              )}

              {!anyLive && currentKind === "focus" && (
                <div className="timer-inline-voice">
                  <span>听一听当前专注计划</span>
                  <RuleSpeaker label="当前方案" text={selectionSpeech} />
                </div>
              )}

              {live && live.kind === "game" && remaining <= 300 && !complete && (
                <div className="timer-reminder" role="status">
                  还有不到 5 分钟，准备找一个合适的保存点吧。
                </div>
              )}
              {complete && (
                <div className="timer-reminder" role="alert">
                  {currentKind === "game"
                    ? "时间到了，保存进度，然后和屏幕说再见吧。"
                    : "专注时间到了！正在保存这次努力。"}
                </div>
              )}

              {!anyLive && currentKind === "game" && timerScheduleBlockMessage && (
                <p className="error" role="status">
                  {timerScheduleBlockMessage}
                </p>
              )}

              <div className="timer-controls">
                {!live ? (
                  <>
                    <button
                      className="primary"
                      disabled={
                        busy ||
                        blockedOtherRunning ||
                        (currentKind === "game" && !allAffordable) ||
                        (currentKind === "game" && Boolean(timerScheduleBlockMessage)) ||
                        switchSessionOccupied
                      }
                      onClick={() => {
                        const requested =
                          currentKind === "focus"
                            ? focusDurationSeconds(focusMinutes)
                            : playDurationSeconds(gameMinutes);
                        if (requested === null) {
                          const limitMsg =
                            currentKind === "focus"
                              ? "请输入 1 到 120 之间的整数分钟。"
                              : "请输入 1 到 180 之间的整数分钟。";
                          setMinuteError(limitMsg);
                          speakChildFeedback("选一个一到一百二十之间的整数分钟，我们从一小段开始吧。");
                          return;
                        }
                        if (currentKind === "game" && !allAffordable) {
                          speakChildFeedback("星星还不够，慢慢积累就好。");
                          return;
                        }
                        if (currentKind === "game" && timerScheduleBlockMessage) {
                          speakChildFeedback(timerScheduleBlockMessage);
                          return;
                        }
                        setMinuteError("");
                        void enableCountdownSound(false);
                        if (canExtendChildSwitch && activeSwitchSession) {
                          void mutate("play_switch_extend", {
                            id: activeSwitchSession.id,
                            child_id: child.id,
                            target_seconds: requested,
                          });
                          return;
                        }
                        const payload: Record<string, unknown> = {
                          child_ids: targetChildren.map((c) => c.id),
                          kind: currentKind,
                          activity_type: currentKind === "game" ? activityType : null,
                          target_seconds: requested,
                        };
                        if (!syncBoth && switchModeActive && selectedSwitchConsole) {
                          payload.switch_binding_id = selectedSwitchConsole.binding_id;
                        }
                        void mutate("play_timer_start", payload);
                      }}
                    >
                      <Play size={19} />
                      {syncBoth
                        ? `两位孩子同步开始${currentKind === "focus" ? "专注" : selectedRate.label}`
                        : currentKind === "focus"
                          ? "开始专注"
                          : canExtendChildSwitch && selectedSwitchConsole
                            ? `追加 Switch（+${Math.round(parsedRequestedSeconds / 60)} 分钟 · ${selectedSwitchConsole.label}）· ${
                                previews[0]?.preview.starsCost
                                  ? `扣 ${previews[0].preview.starsCost} ★`
                                  : "用库存"
                              }`
                            : switchModeActive && selectedSwitchConsole && switchSessionOccupied
                              ? activeSwitchSession?.parent_free
                                ? `${selectedSwitchConsole.label} 家长放行中`
                                : switchSessionMine && switchView?.pending
                                  ? `正在连接 ${selectedSwitchConsole.label}…`
                                  : `${selectedSwitchConsole.label} 正在玩`
                              : switchModeActive && selectedSwitchConsole
                                ? `开始玩 ${selectedSwitchConsole.label} · ${
                                    previews[0]?.preview.starsCost
                                      ? `扣 ${previews[0].preview.starsCost} ★`
                                      : "用库存"
                                  }`
                              : `开始${selectedRate.label}${
                                  previews[0]?.preview.starsCost
                                    ? ` · 扣 ${previews[0].preview.starsCost} ★`
                                    : " · 用库存"
                                }`}
                    </button>
                    {currentKind === "game" && (
                      <button
                        type="button"
                        className="secondary"
                        disabled={busy}
                        onClick={() => setOpenBackfill(true)}
                      >
                        <History size={17} /> 刚才玩过了？补记已玩时间
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    {live.kind === "focus" && (
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={() =>
                          mutate(live.status === "paused" ? "timer_resume" : "timer_pause", {
                            id: live.id,
                          })
                        }
                      >
                        {live.status === "paused" ? <Play size={18} /> : <Pause size={18} />}{" "}
                        {live.status === "paused" ? "继续" : "暂停"}
                      </button>
                    )}
                    <button
                      className="primary"
                      disabled={busy}
                      onClick={() =>
                        live.kind === "game"
                          ? setFinishTargets([live])
                          : mutate("timer_finish", { id: live.id })
                      }
                    >
                      <Square size={17} />
                      {complete ? "完成记录" : "结束并记录"}
                    </button>
                  </>
                )}
              </div>
              <NativeTimerSync
                remainingSeconds={live ? Math.max(1, remaining) : parsedRequestedSeconds || 600}
                label={`${child.nickname}${
                  live
                    ? live.kind === "focus"
                      ? "专注"
                      : timerActivityTitle(live)
                    : currentKind === "focus"
                      ? "专注"
                      : selectedRate.label
                }`}
                running={Boolean(live && live.status === "running" && !complete)}
              />
            </>
          )}

          <p className="small">
            {currentKind === "game"
              ? "开始后会先从对应设备时间库存里扣，库存不够时按每项标准自动扣星星；全程保存在数据库里。"
              : "专注训练不扣星星，提前结束也会保存实际时长。"}
          </p>
        </section>

        <div className="side-stack">
          <section className="panel buddy-panel">
            <ChildAvatar child={child} size={105} />
            <h3>
              {currentKind === "focus" ? "先试 5 分钟就好" : "自己定时间，自己守约"}
            </h3>
            <p>
              {currentKind === "focus"
                ? "清好桌面，只留一件要做的事。完成后站起来，喝口水，伸个懒腰。"
                : "不认识字也能点旁边的小喇叭听说明。调好几分钟再点开始，两个孩子还能一起计时哦。"}
            </p>
            <div className="timer-inline-voice">
              <span>听玩法小提示</span>
              <RuleSpeaker
                label="玩法提示"
                text={currentKind === "focus" ? FOCUS_MODE_HELP_VOICE : PLAY_MODE_HELP_VOICE}
              />
            </div>
          </section>
          <section className="panel">
            <h3>给家长的小提示</h3>
            <p className="muted">
              娱乐计时与补记扣减都会记入星星账本和设备时间账本；不会自动锁屏平板。扣星比例可在「家长空间 → 星星约定」里分别修改。
            </p>
            <div className="notice">
              iPad 锁屏或切到其他 App 后，声音和弹窗提醒不保证出现。返回页面时会按数据库真实时间自动恢复。
            </div>
          </section>
        </div>
      </div>

      <section className="panel">
        <h2>最近的练习与补记</h2>
        {!recentItems.length ? (
          <p className="muted">第一段练习或补记，从今天开始。</p>
        ) : (
          recentItems.map((entry) => {
            if (entry.kind === "backfill") {
              const b = entry.backfill;
              const owner = data.children.find((c) => c.id === b.child_id);
              const invMins = Math.floor(Number(b.inventory_seconds_used || 0) / 60);
              return (
                <div className="history-row" key={`bf-${b.id}`}>
                  <History size={19} />
                  <div>
                    <strong>
                      {syncBoth && owner ? `${owner.nickname} · ` : ""}
                      {b.activity_label} <span className="status-pill is-backfill">补记</span>
                    </strong>
                    <small>
                      {new Intl.DateTimeFormat("zh-CN", {
                        timeZone: data.family.timezone,
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      }).format(new Date(b.created_at))}
                      {b.reason ? ` · ${b.reason}` : ""}
                    </small>
                  </div>
                  <span>{Math.max(1, Math.round(b.duration_seconds / 60))} 分钟</span>
                  <span className="status-pill">
                    {invMins > 0 ? `库存${invMins}分` : ""}
                    {invMins > 0 && b.stars_charged > 0 ? " + " : ""}
                    {b.stars_charged > 0 ? `扣 ${b.stars_charged}★` : invMins === 0 ? "已确认" : ""}
                  </span>
                </div>
              );
            }
            const t = entry.timer;
            const owner = data.children.find((c) => c.id === t.child_id);
            const invMins = Math.floor(Number(t.inventory_seconds_used || 0) / 60);
            const stars = Number(t.stars_charged || 0);
            return (
              <div className="history-row" key={t.id}>
                {t.kind === "focus" ? <TimerIcon size={19} /> : <Gamepad2 size={19} />}
                <div>
                  <strong>
                    {syncBoth && owner ? `${owner.nickname} · ` : ""}
                    {timerActivityTitle(t)}
                  </strong>
                  <small>
                    {new Intl.DateTimeFormat("zh-CN", {
                      timeZone: data.family.timezone,
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    }).format(new Date(t.started_at))}
                    {(invMins > 0 || stars > 0) &&
                      ` · ${invMins > 0 ? `库存${invMins}分` : ""}${invMins > 0 && stars > 0 ? " + " : ""}${stars > 0 ? `扣${stars}★` : ""}`}
                  </small>
                </div>
                <span>{formatDuration(t.actual_seconds || 0)}</span>
                <span className="status-pill">
                  {t.status === "completed"
                    ? t.kind === "game"
                      ? "按时结束"
                      : "完成目标"
                    : t.kind === "game"
                      ? "这次没做到，下次再试"
                      : "已记录努力"}
                </span>
              </div>
            );
          })
        )}
      </section>

      {finishTargets && finishTargets.length > 0 && (
        <Dialog
          title={`这次${finishTargets.length > 1 ? "两位孩子的约定" : timerActivityTitle(finishTargets[0])}怎么样？`}
          close={() => setFinishTargets(null)}
        >
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <p>按约定主动结束会自动打卡「到时间主动结束游戏」；未按约定结束会自动扣 1 颗星星。</p>
          <button
            className="primary full"
            disabled={busy}
            onClick={async () => {
              const result =
                finishTargets.length === 1
                  ? await mutate("timer_finish", {
                      id: finishTargets[0].id,
                      kept_agreement: true,
                    })
                  : await mutate("play_timer_finish_batch", {
                      ids: finishTargets.map((t) => t.id),
                      kept_agreement: true,
                    });
              if (result) setFinishTargets(null);
            }}
          >
            按约定主动结束了（自动打卡）
          </button>
          <button
            className="secondary full"
            disabled={busy}
            onClick={async () => {
              const result =
                finishTargets.length === 1
                  ? await mutate("timer_finish", {
                      id: finishTargets[0].id,
                      kept_agreement: false,
                    })
                  : await mutate("play_timer_finish_batch", {
                      ids: finishTargets.map((t) => t.id),
                      kept_agreement: false,
                    });
              if (result) setFinishTargets(null);
            }}
          >
            这次没做到（自动扣 1 颗星）
          </button>
          <p className="small">超过约定时间 1 分钟按未按时处理并自动扣 1 颗星；误操作可在家长空间撤销。</p>
        </Dialog>
      )}

      {openBackfill && (
        <PlayBackfillDialog
          data={data}
          initialChildId={syncBoth && data.children.length > 1 ? "__both__" : child.id}
          initialActivityType={activityType}
          initialDeviceId={selectedRate.device_id}
          parentUnlocked={parentUnlocked}
          busy={busy}
          mutate={mutate}
          close={() => setOpenBackfill(false)}
        />
      )}
    </>
  );
}
function ParentPanel({
  tab,setTab,
  onPhotoSaved,
  data,
  today,
  token,
  busy,
  mutate,
  edit,
  lock,
  onLogout,
}: {
  tab:string; setTab:(tab:string)=>void;
  data: Dashboard;
  today: string;
  token: string;
  busy: boolean;
  mutate: (a: string, p: Record<string, unknown>) => Promise<any>;
  edit: (x: any) => void;
  lock: () => void;
  onLogout: () => void;
  onPhotoSaved: () => void;
}) {
  const [rewardKind,setRewardKind]=useState<"rewards"|"penalties">("rewards");
  useEffect(() => {
    if (!data.family.hardware_owner && (tab === "tv" || tab === "switchStatus")) {
      setTab("children");
    }
  }, [data.family.hardware_owner, tab, setTab]);
  const pending = data.checkins.filter((c) => c.status === "pending"),
    requests = data.redemptions.filter((r) => r.status === "pending");
  function download(format: "json" | "csv") {
    if (!token) return;
    let content = JSON.stringify(data, null, 2);
    if (format === "csv") {
      const cell = csvCell;
      content =
        "\uFEFF" +
        [
          ["孩子", "日期", "习惯", "状态", "星星", "补录原因"],
          ...data.checkins.map((c) => [
            data.children.find((x) => x.id === c.child_id)?.nickname,
            c.day,
            checkinHabitName(data, c),
            c.status,
            c.stars,
            c.reason,
          ]),
        ]
          .map((r) => r.map(cell).join(","))
          .join("\r\n");
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([content], {
        type: format === "json" ? "application/json" : "text/csv;charset=utf-8",
      }),
    );
    a.download = `成长小岛-${today}.${format}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  return (
    <>
      <div className="heading">
        <div>
          <span className="eyebrow">小岛守护者空间</span>
          <h1>陪伴成长，不替代成长</h1>
          <p>分别设置每个孩子的节奏，给尝试留出空间。</p>
        </div>
        <button className="secondary" onClick={lock} disabled={busy}>
          <Lock size={17} />
          锁定家长空间
        </button>
      </div>
      <div className="parent-tabs">
        {[
          ["children", "孩子与习惯"],
          ["review", "待确认"],
          ["rewards", "奖励和惩罚"],
          ["accountBook", "星星与时间账本"],
          ["starRules", "星星约定"],
          ["settings", "家庭设置"],
          ...(data.family.hardware_owner
            ? [
                ["tv", "电视时间"],
                ["switchStatus", "Switch 状态与记录"],
              ]
            : []),
        ].map(([v, t]) => (
          <button
            key={v}
            className={tab === v ? "active" : ""}
            onClick={() => setTab(v)}
          >
            {t}{v==="review"&&<PendingBadge count={pendingReviewCount(data)}/>}
          </button>
        ))}
      </div>
      {!token ? (
        <div className="notice">家长身份已过期，请重新解锁。</div>
      ) : (
        <>
          {(tab === "accountBook" || tab === "history") && <ParentAccountBook data={data} token={token} busy={busy} mutate={mutate}/> }
          {data.family.hardware_owner && tab === "switchStatus" && <ParentSwitchStatus token={token} timezone={data.family.timezone} dashboard={data} busy={busy} mutate={mutate} refreshDashboard={onPhotoSaved}/> }
          {data.family.hardware_owner && tab === "tv" && <ParentTvSettings key={`${data.tv_settings?.device_id}:${data.tv_settings?.revision}:${!!data.tv_settings?.config}`} data={data} busy={busy} mutate={mutate} token={token}/> }

{tab === "starRules" && <><ParentStarRules data={data} busy={busy} mutate={mutate}/><PlayAgreementRateSettings data={data} busy={busy} mutate={mutate}/></>}
          <div hidden={tab !== "children"}><ParentHabitRules data={data} busy={busy} mutate={mutate}/></div>
          {data.children.map((c) => (
              <section key={c.id} hidden={tab !== "children"} className="panel parent-child-panel">
                <div className="panel-heading">
                  <div className="growth-child parent-child-identity">
                    <PhotoUpload child={c} token={token} onSaved={onPhotoSaved} />
                    <div>
                      <div className="parent-child-name"><h2>{c.nickname}</h2><ChildStarBalance data={data} child={c} /></div>
                      <p>
                        游戏：工作日 {c.weekday_minutes} 分钟 · 周末{" "}
                        {c.weekend_minutes} 分钟
                      </p>
                    </div>
                  </div>
                  <div className="parent-child-actions"><button
                    className="secondary"
                    onClick={() => edit({ kind: "child", item: c })}
                  >
                    编辑资料
                  </button>
                  <button className="secondary" onClick={()=>edit({kind:"customBadge",item:{child_id:c.id}})}><Award size={17}/>颁发成长徽章</button>
                  <button className="primary" onClick={()=>edit({kind:"manualStars",item:{child_id:c.id}})}><Star size={17}/>临时加星星</button></div>
                </div>
              </section>
            ))}
          {tab === "review" && (
            <section className="panel">
              <h2>把努力好好看见</h2>
              <HistoryProposalReview data={data} busy={busy} mutate={mutate}/>
              <TimeBackfillReview data={data} busy={busy} mutate={mutate}/>
              {!pending.length && !requests.length && !(data.history_proposals||[]).some(p=>p.status==="pending") && !(data.time_backfill_requests||[]).some(b=>b.status==="pending") && (
                <div className="empty">
                  <CheckCircle2 size={32} />
                  <h3>所有记录都已确认</h3>
                  <p>今天也给孩子一个具体的鼓励吧。</p>
                </div>
              )}
              <CheckinReviewList data={data} busy={busy} mutate={mutate}/>
              {requests.map((r) => (
                <div className="review-row" key={r.id}>
                  <div>
                    <h3>
                      {data.children.find((x) => x.id === r.child_id)?.nickname}{" "}
                      · {redemptionName(r, data.rewards)}
                    </h3>
                    <p>申请于 {requestTime(r.created_at,data.family.timezone)}</p>
                    <p>兑换 {r.cost} 星星 · 已预留，暂不安排会退回</p>
                    {r.kind === "device_time" && <p>{r.device_name} · 确认后存入 {Math.floor(Number(r.duration_seconds)/60)} 分钟</p>}
                  </div>
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      mutate("redemption_review", { id: r.id, approve: false })
                    }
                  >
                    暂不安排
                  </button>
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() =>
                      mutate("redemption_review", { id: r.id, approve: true })
                    }
                  >
                    确认兑换
                  </button>
                </div>
              ))}
            </section>
          )}
          {tab === "rewards" && <nav className="child-quick-switch reward-kind-switch" aria-label="奖励和惩罚"><button type="button" aria-pressed={rewardKind==="rewards"} onClick={()=>setRewardKind("rewards")}><Gift size={20}/>奖励</button><button type="button" aria-pressed={rewardKind==="penalties"} onClick={()=>setRewardKind("penalties")}><ShieldCheck size={20}/>惩罚</button></nav>}
          {tab === "rewards" && rewardKind==="penalties" && <PenaltyRuleSettings token={token} busy={busy}/>}
          {tab === "rewards" && rewardKind==="rewards" && (
            <section className="panel">
              <div className="panel-heading">
                <h2>一起期待的小事情</h2>
                <button
                  className="primary"
                  onClick={() =>
                    edit({
                      kind: "reward",
                      item: { name: "", cost: 10, child_id: null },
                    })
                  }
                >
                  <Plus size={17} />
                  创建奖励
                </button>
              </div>
              {data.rewards
                .filter(r => !r.archived_at)
                .map((r) => (
                  <div className="admin-row" key={r.id}>
                    <Gift size={22} />
                    <div>
                      <strong>{r.name}</strong>
                      <p>
                        {r.cost} 星星 · {r.kind === "device_time" ? `${Math.floor(Number(r.duration_seconds)/60)} 分钟 · ` : ""}{r.active === false ? "已停用 · " : ""}{" "}
                        {r.child_id
                          ? data.children.find((c) => c.id === r.child_id)
                              ?.nickname
                          : "两个孩子均可兑换"}
                      </p>
                    </div>
                    <button
                      className="text-button"
                      onClick={() => edit({ kind: "reward", item: r })}
                    >
                      编辑
                    </button>
                    <button
                      className="icon-button"
                      aria-label={`删除${r.name}`}
                      disabled={busy}
                      onClick={() => edit({ kind: "deleteReward", item: r })}
                    >
                      <X size={16} />
                    </button>
                  </div>
                ))}
            </section>
          )}
          {(tab === "accountBook" || tab === "history") && (
            <details className="panel history-panel account-history-tools"><summary>补录、休息日与记录修正</summary><section>
              <div className="panel-heading">
                <h2>记录、补录与休息日</h2>
                <button
                  className="secondary"
                  onClick={() =>
                    edit({
                      kind: "rest",
                      item: {
                        child_id: data.children[0]?.id,
                        day: today,
                        is_rest: true,
                      },
                    })
                  }
                >
                  管理休息日
                </button>
              </div>
              <p className="muted">
                补打卡：进入孩子主页后切换日期，再点击对应任务。撤销保留审计记录。
              </p>
              {data.rests.map((r) => (
                <div className="history-row" key={r.id}>
                  <Leaf size={18} />
                  <span>
                    {data.children.find((c) => c.id === r.child_id)?.nickname} ·{" "}
                    {r.day} 休息
                  </span>
                  <small>{r.reason}</small>
                  <button
                    className="text-button"
                    disabled={busy}
                    onClick={() =>
                      mutate("rest_save", {
                        child_id: r.child_id,
                        day: r.day,
                        is_rest: false,
                      })
                    }
                  >
                    取消休息日
                  </button>
                </div>
              ))}
              <h3>游戏记录修正</h3>
              {!data.timers.some(t => t.kind === "game" && t.ended_at) && <p className="history-empty">还没有已结束的游戏记录。</p>}
              {newestFirst(data.timers.filter((t) => t.kind === "game" && t.ended_at), t => t.started_at)
                .slice(0, 10)
                .map((t) => (
                  <div className="history-row" key={t.id}>
                    <span>
                      {data.children.find((c) => c.id === t.child_id)?.nickname}{" "}
                      · {localDay(data.family.timezone, new Date(t.started_at))}{" "}
                      · {t.status === "completed" ? "已守约" : "未守约"}
                    </span>
                    <button
                      className="text-button"
                      onClick={() => edit({ kind: "timerReview", item: t })}
                    >
                      修正记录
                    </button>
                  </div>
                ))}
              <h3>家长颁发的专属成长徽章</h3>
              {!data.custom_badges?.length && <p className="history-empty">还没有颁发过自定义成长徽章，发现孩子的新进步时可以记下来哦。</p>}
              {newestFirst(data.custom_badges||[],b=>b.created_at).slice(0,30).map(b=><div className="history-row" key={b.id}><strong>{data.children.find(c=>c.id===b.child_id)?.nickname} · [{b.rank}] {b.title} · +{b.stars} 星星</strong><span>{b.note||"专属成长纪念"}</span><small>{localDay(data.family.timezone,new Date(b.created_at))}</small></div>)}
              <h3>家长鼓励加星记录</h3>
              {!data.manual_star_grants?.length && <p className="history-empty">还没有临时加星记录，孩子的每份努力都会留在这里。</p>}
              {newestFirst(data.manual_star_grants||[],g=>g.created_at).slice(0,30).map(g=><div className="history-row" key={g.id}><strong>{data.children.find(c=>c.id===g.child_id)?.nickname} · +{g.amount} 星星</strong><span>{g.reason}{g.reversed_at && <><br/><strong>已纠正：−{g.amount} 星星</strong><br/>{g.reversal_reason}</>}</span><small>{localDay(data.family.timezone,new Date(g.created_at))}</small></div>)}
              <h3>最近记录</h3>
              {!data.checkins.length && <p className="history-empty">完成第一次习惯打卡后，就能在这里查看。</p>}
              {newestFirst(data.checkins, c => c.created_at)
                .slice(0, 40)
                .map((c) => (
                  <div className="history-row" key={c.id}>
                    <div>
                      <strong>
                        {
                          data.children.find((x) => x.id === c.child_id)
                            ?.nickname
                        }{" "}
                        · {checkinHabitName(data, c)}
                      </strong>
                      <small>
                        {c.day} {c.reason}
                      </small>
                    </div>
                    <span>
                      {
                        {
                          approved: "已确认",
                          pending: "待确认",
                          undone: "已撤销",
                          rejected: "未确认",
                        }[c.status]
                      }
                    </span>
                    {["approved", "pending"].includes(c.status) && (
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => mutate("undo_checkin", { id: c.id })}
                      >
                        撤销
                      </button>
                    )}
                  </div>
                ))}
            </section></details>
          )}
          {tab === "settings" && (
            <section className="panel settings-panel">
              <h2>家庭设置与数据</h2>
              <p>
                家庭日期与计时统计使用 {data.family.timezone}
                。修改时区会改变今天的日期边界，请谨慎调整。
              </p>
              <button
                className="secondary"
                onClick={() => edit({ kind: "family", item: data.family })}
              >
                <Settings size={18} />
                修改家庭名称与时区
              </button>
              <p className="small">当前登录家庭账号：<strong>{formatAccountLabel(data.family.account)}</strong></p>
              <h3>密码输错保护</h3>
              <label className="check-label"><input type="checkbox" checked={!!data.family.login_lockout_enabled} disabled={busy} onChange={e=>void mutate("parent_lockout",{enabled:e.target.checked})}/>连续输错 5 次，暂停尝试 10 分钟</label>
              <p className="small">默认关闭。关闭时不会因输错次数锁定；开启后可以防止反复猜密码。</p>
              <PasswordSettings />
              {data.family.hardware_owner && <ParentFamilyInvites token={token} />}
              <DevicesPanel data={data} edit={edit}/>
              <h3>导出你的家庭记录</h3>
              <p className="muted">
                JSON 包含完整读取快照；CSV
                包含习惯打卡。下载文件请妥善保存，不包含家长密码。
              </p>
              <div className="button-row">
                <button className="secondary" onClick={() => download("json")}>
                  <Download size={17} />
                  导出 JSON
                </button>
                <button className="secondary" onClick={() => download("csv")}>
                  <Download size={17} />
                  导出 CSV
                </button>
              </div>
              <h3>添加到 iPad 主屏幕</h3>
              <p>
                用 Safari 打开网站 → 轻点分享按钮 →「添加到主屏幕」→
                添加。登录后即可像独立 App 一样打开。
              </p>
              <div className="notice">
                当前版本需要联网打卡，离线自动同步将在后续版本提供。不要清除账号数据作为备份方式。
              </div>
              <button
                className="text-button danger"
                onClick={onLogout}
              >
                <LogOut size={17} />
                退出家长账号
              </button>
            </section>
          )}
        </>
      )}
    </>
  );
}
function Editor({
  inline = false,
  modal,
  data,
  current,
  today,
  selectedDay,
  busy,
  error,
  mutate,
  close,
}: {
  inline?: boolean;
  modal: { kind: string; item?: any };
  data: Dashboard;
  current?: Child;
  today?: string;
  selectedDay: string;
  busy: boolean;
  error: string;
  mutate: (a: string, p: Record<string, unknown>) => Promise<any>;
  close: () => void;
}) {
  const { kind, item: i = {} } = modal;
  const effectiveToday = today || selectedDay;
  const savingsImpact = kind === "redeem" && current ? redemptionSavingsImpact(data, current.id, effectiveToday, Number(i.cost || 0)) : null;
  const isBoundSwitchReward = kind === "redeem" && i.kind === "device_time" && !!data.switch_settings?.enabled && i.device_id === data.switch_settings.device_id;
  const [saveError, setSaveError] = useState("");
  const [rewardSuggestion, setRewardSuggestion] = useState("");
  const [familyTimezone,setFamilyTimezone]=useState(i.timezone||data.family.timezone);
  const [suggestedMinutes,setSuggestedMinutes] = useState(i.duration_seconds ? Number(i.duration_seconds)/60 : 15);
  const [rewardKind,setRewardKind] = useState<"activity"|"device_time">(i.kind||"activity");
  const [week, setWeek] = useState<number[]>(
    i.weekdays || [1, 2, 3, 4, 5, 6, 7],
  );
  const titles: Record<string, string> = {
    child: "编辑小岛居民",
    habit: "设置一个小习惯",
    reward: "设置家庭奖励",
    family: "家庭设置",
    rest: "安排休息日",
    backdate: "补录一次努力",
    redeem: "确认这个小愿望",
    deleteHabit: "移除这个习惯？",
    deleteReward: "移除这个奖励？",
    timerReview: "修正游戏守约记录",
    device: "设置奖励时间设备",
  };
  if (kind === "manualStars") return <Dialog title="家长临时加星星" close={close}><ManualStarsForm data={data} initialChild={i.child_id} busy={busy} error={error} mutate={mutate} close={close}/></Dialog>;
  if (kind === "customBadge") return <Dialog title="颁发自定义成长徽章" close={close}><CustomBadgeModal data={data} initialChild={i.child_id} busy={busy} error={error} mutate={mutate} close={close}/></Dialog>;
  const content = (
    <>
      {inline && <h3>{i.id ? "编辑已有习惯" : "添加新习惯"}</h3>}
      {inline && saveError && <p role="alert" className="error">{saveError}</p>}
      {error && <p role="alert" className="error">{error}</p>}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const v = (k: string) => String(f.get(k) || "");
          const n = (k: string) => Number(f.get(k));
          let action = "",
            payload: Record<string, unknown> = {};
          if (kind === "child") {
            action = "child_save";
            payload = {
              id: i.id,
              nickname: v("nickname"),
              avatar: v("avatar"),
              color: v("color"),
              weekday_minutes: n("weekday_minutes"),
              weekend_minutes: n("weekend_minutes"),
            };
          }
          if (kind === "habit") {
            action = "habit_save";
            payload = {
              ...(i.id ? { id: i.id } : {}),
              child_id: i.child_id,
              name: v("name"),
              icon: v("icon"),
              color: v("color"),
              weekdays: week,
              target_count: n("target_count"),
              target_minutes: n("target_minutes"),
              stars: n("stars"),
              requires_approval: f.has("requires_approval"),
              active: f.has("active"),
            };
          }
          if (kind === "reward") {
            action = "reward_save";
            payload = {
              ...(i.id ? { id: i.id } : {}),
              name: v("name"),
              cost: n("cost"),
              child_id: f.has("make_family_reward")?null:(v("child_id") || null),
              active: f.has("active"),
              kind: rewardKind,
              device_id: rewardKind === "device_time" ? v("device_id") : null,
              duration_seconds: rewardKind === "device_time" ? Number(suggestedMinutes)*60 : null,
            };
          }
          if (kind === "device") {
            action = "device_save";
            payload = {...(i.id ? {id:i.id} : {}),name:v("name"),active:f.has("active"),...(i.id&&i.id===data.tv_settings?.device_id?{}:{cooldown_seconds:n("cooldown_minutes")*60,max_extensions:n("max_extensions"),schedule_enabled:f.has("schedule_enabled"),schedules:JSON.parse(v("device_schedules")||"[]")})};
          }
          if (kind === "family") {
            action = "family_save";
            payload = {
              name: v("name"),
              timezone: v("timezone"),
              ...(v("timezone")!==data.family.timezone&&data.star_rule_versions?.length?{confirm_star_timezone:f.has("confirm_star_timezone")}:{}),
            };
          }
          if (kind === "rest") {
            action = "rest_save";
            payload = {
              child_id: v("child_id"),
              day: v("day"),
              reason: v("reason"),
              is_rest: true,
            };
          }
          if (kind === "backdate") {
            action = "checkin";
            payload = { habit_id: i.id, day: selectedDay, reason: v("reason") };
          }
          if (kind === "redeem") {
            action = "redeem";
            payload = { child_id: current!.id, reward_id: i.id };
          }
          if (kind === "timerReview") {
            action = "timer_review";
            payload = {
              id: i.id,
              kept_agreement: v("kept_agreement") === "true",
              reason: v("reason"),
            };
          }
          if (kind === "deleteHabit") {
            action = "habit_delete";
            payload = { id: i.id };
          }
          if (kind === "deleteReward") {
            action = "reward_delete";
            payload = { id: i.id };
          }
          setSaveError("");
          const result = await mutate(action, payload);
          if (result) close();
          else setSaveError("未能保存，请检查网络或家长解锁状态后重试。填写内容已保留。");
        }}
      >
        {kind === "device" && <>
          <Field label="设备名称"><input name="name" required maxLength={60} defaultValue={i.name} placeholder="例如：客厅电视、Switch"/></Field>
          <label className="checkbox"><input type="checkbox" name="active" defaultChecked={i.active !== false}/>启用这个时间类别</label>
          {(!i.id||i.id!==data.tv_settings?.device_id)&&<>
            <DeviceScheduleFields device={i} timezone={data.family.timezone}/>
            <Field label="每次结束后休息（分钟）"><input name="cooldown_minutes" type="number" required min="0" max="1440" step="1" defaultValue={(i.cooldown_seconds??900)/60}/></Field>
            <Field label="每次最多追加几次"><input name="max_extensions" type="number" required min="0" max="20" step="1" defaultValue={i.max_extensions??1}/></Field>
            <p className="small">0 表示不设冷却或不允许追加。按孩子分别计算；修改只影响下一次开始，不改变正在使用的约定。</p>
          </>}

          <p className="small">停用后不能开始新的奖励计时，已存余额和使用记录保留。这里不连接或控制设备。</p>
        </>}
        {kind === "child" && (
          <>
            <Field label="昵称">
              <input
                name="nickname"
                defaultValue={i.nickname}
                required
                maxLength={20}
              />
            </Field>
            <div className="form-two">
              <Field label="动物伙伴">
                <select name="avatar" defaultValue={i.avatar}>
                  <option value="fox">小狐狸</option>
                  <option value="bear">小熊</option>
                </select>
              </Field>
              <Field label="主题颜色">
                <input type="color" name="color" defaultValue={i.color} />
              </Field>
              <Field label="工作日游戏（分钟）">
                <input
                  type="number"
                  name="weekday_minutes"
                  min="0"
                  max="180"
                  defaultValue={i.weekday_minutes}
                />
              </Field>
              <Field label="周末游戏（分钟）">
                <input
                  type="number"
                  name="weekend_minutes"
                  min="0"
                  max="180"
                  defaultValue={i.weekend_minutes}
                />
              </Field>
            </div>
          </>
        )}
        {kind === "habit" && (
          <>
            {<>
              <Field label="从一个生活小步骤开始（可选）">
                <select aria-label="生活习惯模板" defaultValue="" onChange={e => {
                  const template = habitTemplates.find(t => t.id === e.currentTarget.value);
                  const form = e.currentTarget.form;
                  if (!template || !form) return;
                  (form.elements.namedItem("name") as HTMLInputElement).value = template.name;
                  (form.elements.namedItem("icon") as HTMLSelectElement).value = habitIcon(template.icon);
                }}>
                  <option value="">自己填写，或选择一个建议</option>
                  {habitTemplates.map(t => <option value={t.id} key={t.id}>{t.name}</option>)}
                </select>
              </Field>
              <p className="small">只填入建议，不会自动保存。可以继续修改星期、星星和审核方式，再保存给这个孩子。陪伴、吃饭和阅读不需要靠积分换取。</p>
            </>}
            <Field label="习惯名称">
              <input
                name="name"
                defaultValue={i.name}
                required
                maxLength={60}
              />
            </Field>
            <div className="form-two">
              <Field label="图标">
                <select name="icon" defaultValue={habitIcon(i.icon)}>
                  {Object.keys(icons).map((k) => (
                    <option value={k} key={k}>
                      {({
                        star: "星星",
                        shirt: "穿衣",
                        meal: "吃饭",
                        wash: "洗漱",
                        water: "喝水",
                        family: "陪伴",
                        book: "阅读",
                        focus: "专注",
                        game: "游戏",
                        bag: "书包",
                        tidy: "整理",
                        moon: "睡眠",
                        sport: "运动",
                        heart: "爱心",
                      } as Record<string, string>)[k] || k}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="颜色">
                <input name="color" type="color" defaultValue={i.color} />
              </Field>
            </div>
            <label className="field">
              <span>执行星期</span>
              <div className="button-row"><button type="button" className="secondary" onClick={()=>setWeek([1,2,3,4,5,6,7])}>全选星期</button><button type="button" className="secondary" onClick={()=>setWeek([])}>清除星期</button></div><div className="weekday-options">
                {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                  <button
                    type="button"
                    className={week.includes(d) ? "selected" : ""}
                    key={d}
                    onClick={() =>
                      setWeek(
                        week.includes(d)
                          ? week.filter((x) => x !== d)
                          : [...week, d],
                      )
                    }
                  >
                    {dayNames[d % 7]}
                  </button>
                ))}
              </div>
            </label>
            <div className="form-two">
              <Field label="每日目标次数">
                <input
                  type="number"
                  name="target_count"
                  min="1"
                  max="20"
                  defaultValue={i.target_count}
                />
              </Field>
              <Field label="目标时长（0 表示不计时）">
                <input
                  type="number"
                  name="target_minutes"
                  min="0"
                  max="120"
                  defaultValue={i.target_minutes}
                />
              </Field>
              <Field label="每次奖励星星">
                <input
                  type="number"
                  name="stars"
                  min="0"
                  max="20"
                  defaultValue={i.stars}
                />
              </Field>
            </div>
            <label className="checkbox">
              <input
                type="checkbox"
                name="requires_approval"
                defaultChecked={i.id ? i.requires_approval : true}
              />
              需要家长审核后发放星星
            </label>
            <label className="checkbox">
              <input type="checkbox" name="active" defaultChecked={i.active} />
              启用这个习惯
            </label>
          </>
        )}
        {kind === "reward" && (
          <>
            {!i.id && <>
              <Field label="温暖的家庭奖励建议（可选）">
                <select aria-label="家庭奖励模板" value={rewardSuggestion} onChange={e => {
                  const choice = rewardTemplates.find(t => t.id === e.currentTarget.value);
                  setRewardSuggestion(e.currentTarget.value);
                  const form = e.currentTarget.form;
                  if (!choice || !form) return;
                  const minutes = "minutes" in choice ? choice.minutes : undefined;
                  if (minutes) {setSuggestedMinutes(minutes);setRewardKind("device_time");} else setRewardKind("activity");
                  (form.elements.namedItem("name") as HTMLInputElement).value = choice.name;
                  (form.elements.namedItem("cost") as HTMLInputElement).value = String(choice.cost);
                }}>
                  <option value="">自己填写，或选择一个建议</option>
                  {rewardTemplates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </Field>
              <p className="small">星星数量只是可调整的建议。选择模板不会保存；修改好后再确认。愿望储蓄是奖励名称，不会自动建立储蓄账户。</p>
            </>}
            <Field label="奖励名称">
              <input
                name="name"
                defaultValue={i.name}
                required
                maxLength={60}
              />
            </Field>
            <Field label="奖励类型"><select aria-label="奖励类型" value={rewardKind} onChange={e=>setRewardKind(e.target.value as "activity"|"device_time")}><option value="activity">普通家庭奖励</option><option value="device_time">可计时的设备奖励</option></select></Field>
            {rewardKind === "device_time" && <>
              <Field label="奖励时间设备"><select name="device_id" aria-label="奖励时间设备" required defaultValue={i.device_id||""}><option value="">请选择设备</option>{(data.devices||[]).filter(d=>d.active||d.id===i.device_id).map(d=><option key={d.id} value={d.id}>{d.name}{!d.active?"（已停用）":""}</option>)}</select></Field>
              {!(data.devices||[]).some(d=>d.active)&&<p className="notice">请先在家长空间 → 家庭设置添加设备名称，再创建时间奖励。</p>}
              <Field label="每次兑换的分钟数"><input aria-label="奖励约定分钟" type="number" min="1" max="180" step="1" required value={suggestedMinutes} onChange={e=>setSuggestedMinutes(Number(e.target.value))}/></Field>
              <p className="small">所有时间奖励兑换后立即自动到账，不需要家长确认。分钟数以此字段为准，名称不会自动重写。孩子点击开始后按真实时间消耗，不能暂停；不控制实际设备。</p>
            </>}
            <Field label="需要星星">
              <input
                type="number"
                name="cost"
                min="1"
                max="10000"
                defaultValue={i.cost}
              />
            </Field>
            <p className="small">新奖励全家共用；兑换时按孩子独立扣星和到账。</p>
            {i.child_id&&<label className="checkbox"><input type="checkbox" name="make_family_reward"/>将此旧奖励改为全家共用（未勾选时保留原适用范围）</label>}
            <input type="hidden" name="child_id" value={i.child_id||""}/>

            <label className="checkbox"><input type="checkbox" name="active" defaultChecked={i.active !== false}/>启用这个奖励</label>
            <p className="small">选择“可计时的设备奖励”才会发放时间；绑定电视的奖励自动到账，其他设备奖励需审核。名称中的文字不用于计算额度，不会自动打开或关闭设备。</p>
            <p className="small">基本阅读、吃饭和陪伴不需要积分；可奖励的是选择故事、活动或特别点心的机会。</p>
          </>
        )}
        {kind === "family" && (
          <>
            <Field label="家庭名称">
              <input
                name="name"
                defaultValue={i.name}
                maxLength={40}
                required
              />
            </Field>
            <Field label="时区（IANA 名称）">
              <input
                name="timezone"
                value={familyTimezone}
                onChange={e=>setFamilyTimezone(e.target.value)}
                list="timezones"
                required
              />
              <datalist id="timezones">
                <option>Asia/Shanghai</option>
                <option>Asia/Singapore</option>
                <option>America/New_York</option>
                <option>Europe/London</option>
              </datalist>
            </Field>
            <TimezoneStarNotice data={data} timezone={familyTimezone}/>
          </>
        )}
        {kind === "rest" && (
          <>
            <Field label="孩子">
              <select name="child_id" defaultValue={i.child_id}>
                {data.children.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nickname}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="休息日期">
              <input type="date" name="day" defaultValue={i.day} required />
            </Field>
            <Field label="原因（可选）">
              <input
                name="reason"
                maxLength={300}
                placeholder="旅行、身体不舒服，或只是想休息"
              />
            </Field>
            <p className="small">
              休息日不计入目标；已有记录会保留，不会抹掉努力。
            </p>
          </>
        )}
        {kind === "backdate" && (
          <>
            <p>
              为 {selectedDay} 补录「{i.name}」。
            </p>
            <Field label="补录原因">
              <input
                name="reason"
                required
                maxLength={300}
                placeholder="例如：昨天完成了，忘记打卡"
              />
            </Field>
          </>
        )}
        {kind === "redeem" && (
          <>
            <div className="reward-confirm">
              <Gift size={35} />
              <div className="reward-title"><h3>{i.name}</h3><RuleSpeaker label={i.name} text={rewardExplanation(i,{tv:data.tv_settings?.device_id,switch:data.switch_settings?.enabled?data.switch_settings.device_id:null})}/></div>
              <p>{i.cost} 颗星星 · {isBoundSwitchReward ? "确认兑换后累加Switch余额" : i.kind === "device_time" ? "确认后时间自动到账" : "提交后等待家长确认"}</p>
            </div>
            {savingsImpact?.dropsTier && (
              <div className="savings-drop-warning" role="note">
                <div className="savings-drop-head">
                  <strong>存星利息提醒</strong>
                  <RuleSpeaker label="存星利息提醒" text={SAVINGS_DROP_WARNING_VOICE} />
                </div>
                <p>
                  这次兑换后余额会降到 <strong>{savingsImpact.afterBalance}</strong> 星
                  {savingsImpact.crossedThreshold ? `（低于 ${savingsImpact.crossedThreshold} 星档位）` : ""}，
                  {savingsImpact.lostThisWeek > 0
                    ? `本周下周一（${savingsImpact.payoutDay.slice(5)}）预计少领 ${savingsImpact.lostThisWeek} 颗存星利息`
                    : `下周存星利息预计少领 ${savingsImpact.lostNextWeek} 颗星`}
                  。要现在换，还是等周一领完利息再换？
                </p>
              </div>
            )}
            <p className="small">
              {isBoundSwitchReward ? "确认兑换后扣除星星并累加Switch余额，不会立即启动；开始使用时还会单独确认发送多少分钟到主机。" : i.kind === "device_time" ? "确认后扣除星星，时间累加到你的可用余额。准备好后再开始使用，仍需遵守允许时段和冷却约定。每次重新确认都会再次扣星并充值。" : "星星会先预留。如果家长暂不安排，星星会自动退回。每次重新确认都会创建一笔新的兑换，并再次预留星星。"}
            </p>
          </>
        )}
        {kind === "timerReview" && (
          <>
            <Field label="实际守约情况">
              <select
                name="kept_agreement"
                defaultValue={i.status === "completed" ? "true" : "false"}
              >
                <option value="true">按约定主动结束</option>
                <option value="false">这次没有做到</option>
              </select>
            </Field>
            <Field label="修正原因">
              <input name="reason" required maxLength={300} />
            </Field>
            <p className="small">修正保留审计信息，不会扣除已有星星。</p>
          </>
        )}
        {kind.startsWith("delete") && (
          <p>「{i.name}」将不再展示，历史记录仍然保留。</p>
        )}
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={close}>
            取消
          </button>
          <button
            type="submit"
            className="primary"
            disabled={busy || (kind === "habit" && !week.length)}
          >
            {busy
              ? "正在保存…"
              : kind === "redeem"
                ? isBoundSwitchReward || i.kind === "device_time" ? "确认兑换" : "提交愿望"
                : kind.startsWith("delete")
                  ? "确认移除"
                  : "保存"}
          </button>
        </div>
      </form>
    </>
  );
  return inline ? <section id={"habit-"+(i.id || "new-"+i.child_id)} className="habit-inline-editor" aria-label={i.id ? "编辑已有习惯" : "添加新习惯"}>{content}</section>
    : <Dialog title={titles[kind] || "编辑"} close={close}>{content}</Dialog>;
}



