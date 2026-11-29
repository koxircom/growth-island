import { balance, type Dashboard, type FamilyDevice, type Timer } from "./model";

export type PlayActivityType = "game" | "tablet" | "switch" | "tv";

export type PlayAgreementRate = {
  family_id?: string;
  activity_type: PlayActivityType;
  label: string;
  stars_per_unit: number;
  unit_minutes: number;
  default_minutes: number;
  device_id: string | null;
  sort_order: number;
  updated_at?: string;
};

export type TimeBackfillRequest = {
  id: string;
  family_id?: string;
  child_id: string;
  activity_type: PlayActivityType;
  activity_label: string;
  device_id: string | null;
  duration_seconds: number;
  stars_per_unit: number;
  unit_minutes: number;
  inventory_seconds_used: number;
  stars_charged: number;
  reason: string;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  created_at: string;
  reviewed_at: string | null;
};

export type PlayChargePreview = {
  requestedSeconds: number;
  availableInventorySeconds: number;
  inventoryUsedSeconds: number;
  shortfallSeconds: number;
  starsCost: number;
  grantSeconds: number;
  surplusSeconds: number;
  resultingInventorySeconds: number;
  currentStars: number;
  remainingStars: number;
  affordable: boolean;
};

export type DeviceExchangeRate = {
  stars_per_unit: number;
  unit_minutes: number;
  unit_seconds: number;
  default_minutes: number;
};

export const PLAY_ACTIVITY_ORDER: PlayActivityType[] = ["tablet", "switch", "tv"];
export const PLAY_DURATION_PRESETS = [10, 15, 20, 30, 45, 60] as const;

export const DEFAULT_PLAY_RATES: readonly PlayAgreementRate[] = [
  {
    activity_type: "tablet",
    label: "平板",
    stars_per_unit: 10,
    unit_minutes: 45,
    default_minutes: 45,
    device_id: null,
    sort_order: 1,
  },
  {
    activity_type: "switch",
    label: "Switch",
    stars_per_unit: 10,
    unit_minutes: 60,
    default_minutes: 60,
    device_id: null,
    sort_order: 2,
  },
  {
    activity_type: "tv",
    label: "电视机",
    stars_per_unit: 6,
    unit_minutes: 45,
    default_minutes: 45,
    device_id: null,
    sort_order: 3,
  },
];

function matchDefaultDeviceId(type: PlayActivityType, devices: FamilyDevice[]): string | null {
  if (type === "tablet") return devices.find((d) => d.name === "平板")?.id || null;
  if (type === "switch") return devices.find((d) => d.name.toLowerCase() === "switch")?.id || null;
  if (type === "tv") return devices.find((d) => d.name === "电视")?.id || null;
  return null;
}

/** Resolve all 4 play-agreement rate configurations with fallback defaults and device linkage. */
export function resolvedPlayRates(data: Pick<Dashboard, "play_agreement_rates" | "devices">): PlayAgreementRate[] {
  const existing = data.play_agreement_rates || [];
  const devices = data.devices || [];
  return PLAY_ACTIVITY_ORDER.map((type) => {
    const fallback = DEFAULT_PLAY_RATES.find((d) => d.activity_type === type)!;
    const saved = existing.find((r) => r.activity_type === type);
    if (!saved) {
      return {
        ...fallback,
        device_id: matchDefaultDeviceId(type, devices),
      };
    }
    return {
      ...saved,
      stars_per_unit: Number(saved.stars_per_unit) || fallback.stars_per_unit,
      unit_minutes: Number(saved.unit_minutes) || fallback.unit_minutes,
      default_minutes: Number(saved.default_minutes) || fallback.default_minutes,
      device_id: saved.device_id ?? matchDefaultDeviceId(type, devices),
    };
  });
}

/** Validate custom duration input for entertainment timers and backfill (1..180 integer minutes). */
export function playDurationSeconds(rawMinutes: string | number): number | null {
  const text = String(rawMinutes).trim();
  if (!/^\d{1,3}$/.test(text)) return null;
  const n = Number(text);
  if (!Number.isInteger(n) || n < 1 || n > 180) return null;
  return n * 60;
}

/** Read current available device time inventory in seconds for a child and device. */
export function availableDeviceSeconds(
  data: Pick<Dashboard, "device_time_balances">,
  childId: string,
  deviceId: string | null | undefined,
): number {
  if (!deviceId) return 0;
  const row = (data.device_time_balances || []).find(
    (b) => b.child_id === childId && b.device_id === deviceId,
  );
  return Math.max(0, Math.floor(Number(row?.balance_seconds || 0)));
}

/**
 * Consume device inventory first; convert only remaining shortfall seconds into integer stars
 * using integer ceiling math: ceil((shortfallSeconds * stars_per_unit) / unit_seconds).
 * Any rounding surplus above shortfall stays in the device time balance.
 */
export function calculatePlayCharge(
  requestedSeconds: number,
  inventorySeconds: number,
  rate: Pick<PlayAgreementRate, "stars_per_unit" | "unit_minutes"> & { unit_seconds?: number },
  currentStars = 0,
): PlayChargePreview {
  const safeReq = Math.max(0, Math.floor(Number(requestedSeconds) || 0));
  const safeInv = Math.max(0, Math.floor(Number(inventorySeconds) || 0));
  const inventoryUsedSeconds = Math.min(safeInv, safeReq);
  const shortfallSeconds = Math.max(0, safeReq - inventoryUsedSeconds);
  const denom = Math.max(
    1,
    Math.floor(Number(rate.unit_seconds) || Math.floor(Number(rate.unit_minutes) || 1) * 60),
  );
  const unitStars = Math.max(1, Math.floor(Number(rate.stars_per_unit) || 1));
  const starsCost =
    shortfallSeconds > 0
      ? Math.ceil((shortfallSeconds * unitStars) / denom)
      : 0;
  const grantSeconds =
    starsCost > 0
      ? Math.max(shortfallSeconds, Math.floor((starsCost * denom) / unitStars))
      : 0;
  const surplusSeconds = Math.max(0, grantSeconds - shortfallSeconds);
  const resultingInventorySeconds = Math.max(0, safeInv + grantSeconds - safeReq);
  const remainingStars = currentStars - starsCost;
  return {
    requestedSeconds: safeReq,
    availableInventorySeconds: safeInv,
    inventoryUsedSeconds,
    shortfallSeconds,
    starsCost,
    grantSeconds,
    surplusSeconds,
    resultingInventorySeconds,
    currentStars,
    remainingStars,
    affordable: currentStars >= starsCost,
  };
}

function formatSecsCompact(seconds: number): string {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Resolve star -> device-time exchange rate for a device using exact DB priority:
 * 1) play_agreement_rates matched by device_id
 * 2) active device_time reward for device_id / child_id
 * 3) hardware role fallback (switch_settings / tv_settings)
 */
export function resolveDeviceExchangeRate(
  data: Pick<Dashboard, "play_agreement_rates" | "devices" | "rewards" | "switch_settings" | "tv_settings">,
  deviceId: string | null | undefined,
  childId?: string | null,
): DeviceExchangeRate | null {
  if (!deviceId) return null;
  const rates = resolvedPlayRates(data);
  const direct = rates.find((r) => r.device_id === deviceId);
  if (direct && direct.stars_per_unit > 0 && direct.unit_minutes > 0) {
    return {
      stars_per_unit: direct.stars_per_unit,
      unit_minutes: direct.unit_minutes,
      unit_seconds: direct.unit_minutes * 60,
      default_minutes: direct.default_minutes,
    };
  }
  const rewardPool = (data.rewards || [])
    .filter(
      (rw) =>
        rw.active &&
        rw.kind === "device_time" &&
        rw.device_id === deviceId &&
        Number(rw.cost) > 0 &&
        Number(rw.duration_seconds) > 0 &&
        (!rw.child_id || rw.child_id === childId),
    )
    .sort((a, b) => {
      const aChild = a.child_id ? 0 : 1;
      const bChild = b.child_id ? 0 : 1;
      if (aChild !== bChild) return aChild - bChild;
      return Number(a.duration_seconds) - Number(b.duration_seconds) || Number(a.cost) - Number(b.cost);
    });
  if (rewardPool.length > 0) {
    const rw = rewardPool[0];
    const secs = Math.max(60, Math.floor(Number(rw.duration_seconds)));
    const mins = Math.max(1, Math.round(secs / 60));
    return {
      stars_per_unit: Math.floor(Number(rw.cost)),
      unit_minutes: mins,
      unit_seconds: secs,
      default_minutes: Math.min(180, mins),
    };
  }
  if (data.switch_settings?.device_id === deviceId) {
    const sw = rates.find((r) => r.activity_type === "switch") || DEFAULT_PLAY_RATES[1];
    return {
      stars_per_unit: sw.stars_per_unit,
      unit_minutes: sw.unit_minutes,
      unit_seconds: sw.unit_minutes * 60,
      default_minutes: sw.default_minutes,
    };
  }
  if (data.tv_settings?.device_id === deviceId) {
    const tv = rates.find((r) => r.activity_type === "tv") || DEFAULT_PLAY_RATES[2];
    return {
      stars_per_unit: tv.stars_per_unit,
      unit_minutes: tv.unit_minutes,
      unit_seconds: tv.unit_minutes * 60,
      default_minutes: tv.default_minutes,
    };
  }
  return null;
}

/**
 * Maximum selectable device seconds (in [0, capSeconds]) using existing inventory plus
 * affordable star auto-exchange.
 */
export function maxAutoExchangeSeconds(
  availableSeconds: number,
  currentStars: number,
  rate: Pick<DeviceExchangeRate, "stars_per_unit" | "unit_seconds"> | null,
  capSeconds = 10800,
): number {
  const safeCap = Math.max(0, Math.floor(Number(capSeconds) || 0));
  const safeInv = Math.max(0, Math.floor(Number(availableSeconds) || 0));
  const safeStars = Math.max(0, Math.floor(Number(currentStars) || 0));
  if (!rate || safeStars <= 0 || rate.stars_per_unit <= 0 || rate.unit_seconds <= 0) {
    return Math.min(safeCap, safeInv);
  }
  const extraSeconds = Math.floor((safeStars * rate.unit_seconds) / rate.stars_per_unit);
  return Math.min(safeCap, safeInv + extraSeconds);
}

/** Concise Simplified Chinese summary of automatic star -> device-time exchange. */
export function formatAutoExchangeSummary(preview: PlayChargePreview): string {
  if (preview.shortfallSeconds <= 0) return "";
  if (!preview.affordable) {
    return `需要自动兑换，还差 ${Math.max(1, preview.starsCost - preview.currentStars)} ★（共需 ${preview.starsCost} ★）`;
  }
  if (preview.surplusSeconds > 0) {
    return `不足自动扣 ${preview.starsCost} ★ 兑 ${formatSecsCompact(preview.grantSeconds)}，余额剩 ${formatSecsCompact(preview.resultingInventorySeconds)}`;
  }
  return `不足自动扣 ${preview.starsCost} ★ 兑 ${formatSecsCompact(preview.grantSeconds)}`;
}

/** Compute live charge preview for a child and activity rate from dashboard balances. */
export function previewChildPlayCharge(
  data: Dashboard,
  childId: string,
  requestedSeconds: number,
  rate: Pick<PlayAgreementRate, "stars_per_unit" | "unit_minutes" | "device_id">,
): PlayChargePreview {
  const inv = availableDeviceSeconds(data, childId, rate.device_id);
  const stars = balance(data, childId);
  return calculatePlayCharge(requestedSeconds, inv, rate, stars);
}

/** Format human-readable rate summary (e.g. "5 ★ / 15 分钟"). */
export function formatPlayRate(rate: Pick<PlayAgreementRate, "stars_per_unit" | "unit_minutes">): string {
  return `${rate.stars_per_unit} ★ / ${rate.unit_minutes} 分钟`;
}

/** Display title for timer rows across history, countdown alerts, and statistics. */
export function timerActivityTitle(t: Pick<Timer, "kind" | "activity_label" | "activity_type">): string {
  if (t.kind === "focus") return "专注训练";
  const label = t.activity_label?.trim();
  if (label) return label === "游戏" ? "游戏约定" : `${label}约定`;
  if (t.activity_type === "tablet") return "平板约定";
  if (t.activity_type === "switch") return "Switch约定";
  if (t.activity_type === "tv") return "电视机约定";
  return "游戏约定";
}

export const TIMER_INTRO_VOICE =
  "这里可以自己定时间哦！选好想做的事和几分钟，点开始，时间到会提醒你。";
export const PLAY_MODE_HELP_VOICE =
  "先选玩哪一项和几分钟哦！有时间库存先用库存，不够就自动扣星星。";
export const FOCUS_MODE_HELP_VOICE =
  "选一个想专注的分钟数，点开始就倒计时啦。做完一小段，给自己点个赞！";
export const DUAL_SYNC_HELP_VOICE =
  "点两个孩子一起，哥哥和妹妹就能同时开始计时，一起遵守约定啦。";
export const BACKFILL_HELP_VOICE =
  "刚才忘了先点计时也没关系，选好刚才玩了几分钟，提交给家长确认就行啦。";
export const PLAY_STARTED_VOICE =
  "计时开始啦，自己定好的时间要认真遵守哦，快到时间记得保存进度。";

/** Natural Chinese read-aloud description of the active timer/activity selection for pre-literate kids. */
export function describePlaySelectionSpeech({
  kind,
  minutes,
  activityLabel,
  previews,
}: {
  kind: "focus" | "game";
  minutes: number;
  activityLabel?: string;
  previews?: Array<{ nickname: string; preview: PlayChargePreview }>;
}): string {
  const safeMins = Math.max(1, Math.round(Number(minutes) || 0));
  if (kind === "focus") {
    return `选好了专注 ${safeMins} 分钟，准备好点绿色开始按钮就开始倒计时啦。`;
  }
  const label = activityLabel?.trim() || "娱乐";
  if (!previews || !previews.length) {
    return `选好了${label}，一共 ${safeMins} 分钟。点开始就会优先用时间库存，不够部分自动扣星星。`;
  }
  if (previews.length === 1) {
    const { nickname, preview } = previews[0];
    const invMins = Math.floor(preview.inventoryUsedSeconds / 60);
    if (!preview.affordable) {
      return `${nickname}选了${label} ${safeMins} 分钟，需要 ${preview.starsCost} 颗星星，现在星星还不够哦，先去攒一点吧。`;
    }
    if (preview.starsCost === 0) {
      return `${nickname}选了${label} ${safeMins} 分钟，时间库存够用，这次不扣星星，点开始就行啦！`;
    }
    if (invMins > 0) {
      return `${nickname}选了${label} ${safeMins} 分钟，先用库存 ${invMins} 分钟，不够的扣 ${preview.starsCost} 颗星星，点开始就行啦。`;
    }
    return `${nickname}选了${label} ${safeMins} 分钟，自动扣 ${preview.starsCost} 颗星星，点开始就倒计时啦。`;
  }
  const parts = previews.map(({ nickname, preview }) =>
    preview.starsCost === 0
      ? `${nickname}用库存不扣星星`
      : preview.affordable
        ? `${nickname}扣${preview.starsCost}颗星星`
        : `${nickname}星星还不够`,
  );
  return `两位孩子一起玩${label} ${safeMins} 分钟，${parts.join("，")}。`;
}

