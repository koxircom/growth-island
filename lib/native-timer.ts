export type TimerDevicePlatform = "android" | "ios" | "desktop";

export const DEFAULT_IOS_SHORTCUT_NAME = "成长小岛倒计时";

export function detectTimerDevice(
  ua = typeof navigator !== "undefined" ? navigator.userAgent : "",
  maxTouchPoints = typeof navigator !== "undefined" ? navigator.maxTouchPoints || 0 : 0,
): TimerDevicePlatform {
  if (/android/i.test(ua)) return "android";
  if (/iphone|ipad|ipod/i.test(ua)) return "ios";
  if (/macintosh/i.test(ua) && maxTouchPoints > 1) return "ios";
  return "desktop";
}

function clampTimerSeconds(seconds: number): number {
  if (!Number.isFinite(seconds)) return 60;
  return Math.max(1, Math.min(86400, Math.round(seconds)));
}

/** Builds an Android Clock SET_TIMER intent URL (supported on Xiaomi MIUI / HyperOS & stock Android). */
export function buildAndroidTimerIntentUrl(seconds: number, label: string): string {
  const safeSeconds = clampTimerSeconds(seconds);
  const safeLabel = (label || "").trim() || DEFAULT_IOS_SHORTCUT_NAME;
  return (
    `intent:#Intent;action=android.intent.action.SET_TIMER;` +
    `i.android.intent.extra.alarm.LENGTH=${safeSeconds};` +
    `S.android.intent.extra.alarm.MESSAGE=${encodeURIComponent(safeLabel)};` +
    `B.android.intent.extra.alarm.SKIP_UI=false;end`
  );
}

/** Builds an Apple Shortcuts URL passing rounded-up minutes to trigger iOS/iPadOS system Clock timer. */
export function buildIosShortcutTimerUrl(seconds: number, shortcutName = DEFAULT_IOS_SHORTCUT_NAME): string {
  const safeSeconds = clampTimerSeconds(seconds);
  const minutes = Math.max(1, Math.ceil(safeSeconds / 60));
  return `shortcuts://run-shortcut?name=${encodeURIComponent(shortcutName)}&input=text&text=${minutes}`;
}

export type NativeTimerLink = {
  platform: TimerDevicePlatform;
  url: string | null;
  buttonLabel: string;
  hint: string;
  minutes: number;
};

export function buildNativeTimerLink(
  platform: TimerDevicePlatform,
  seconds: number,
  label: string,
  shortcutName = DEFAULT_IOS_SHORTCUT_NAME,
): NativeTimerLink {
  const safeSeconds = clampTimerSeconds(seconds);
  const minutes = Math.max(1, Math.ceil(safeSeconds / 60));

  if (platform === "android") {
    return {
      platform,
      url: buildAndroidTimerIntentUrl(safeSeconds, label),
      buttonLabel: "同步到手机自带倒计时",
      hint: "会打开小米/安卓系统「时钟」预填本次时长，锁屏照样持续响铃。",
      minutes,
    };
  }
  if (platform === "ios") {
    return {
      platform,
      url: buildIosShortcutTimerUrl(safeSeconds, shortcutName),
      buttonLabel: `通过快捷指令启系统倒计时（${minutes} 分钟）`,
      hint: `需先在「快捷指令」App 创建名为「${shortcutName}」的 2 步指令，锁屏后也能持续响铃。`,
      minutes,
    };
  }
  return {
    platform,
    url: null,
    buttonLabel: "",
    hint: "当前为电脑浏览器；亮屏停留网页，到期会持续循环响铃直到点「停止响铃」。",
    minutes,
  };
}

type WakeLockSentinelLike = {
  release: () => Promise<void>;
};

export async function requestScreenWakeLock(): Promise<(() => void) | null> {
  try {
    const nav = globalThis.navigator as
      | (Navigator & { wakeLock?: { request?: (kind: string) => Promise<WakeLockSentinelLike> } })
      | undefined;
    const sentinel = await nav?.wakeLock?.request?.("screen");
    if (!sentinel) return null;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      void sentinel.release().catch(() => {});
    };
  } catch {
    return null;
  }
}
