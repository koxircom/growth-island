export type SwitchRedemption = {
 id:string;child_id:string;device_id:string;device_name:string;reward_name:string;cost:number;
 duration_seconds:number;status:"pending"|"approved"|"rejected";created_at:string;reviewed_at:string|null;credited_seconds:number|string|null;
};
export type SwitchOperations = {
 read_at:string;devices:{id:string;name:string;active:boolean}[];children:{id:string;nickname:string}[];
 balances:{child_id:string;device_id:string;seconds:number|string}[];
 redemptions:SwitchRedemption[];
 usage:{id:string;child_id:string;device_id:string;device_name:string;started_at:string;deadline_at:string;ended_at:string|null;reserved_seconds:number;actual_seconds:number;status:string}[];
};
// Local accounting is not Switch telemetry or proof that a command was applied.
// No UI or generic MQTT ACK may promote an order to "confirmed".
export function redemptionDiagnosis(r:SwitchRedemption) {
 if(r.status==="pending") return {label:"等待家长确认",detail:"尚未批准，未给时间钱包入账。",attention:false};
 if(r.status==="rejected") return {label:"兑换未通过",detail:"家长未批准本次兑换。",attention:false};
 if(r.credited_seconds===null || Number(r.credited_seconds)!==r.duration_seconds)
  return {label:"到账异常，需人工核查",detail:"已批准，但时间入账记录缺失或与兑换时长不一致。不要再次兑换，请先核查账本。",attention:true};
 return {label:"钱包已到账 · 设备生效未知",detail:"仅确认小岛时间钱包已入账。当前应用未接入 Switch 状态和可关联本次兑换的设备回执，不能证明主机已加时。",attention:true};
}
export const switchStatusLimitations = {
 online:"未知（未接入设备状态）",
 remaining:"未知（无设备上报）",
 explanation:"小岛倒计时和钱包余额不是 Switch 剩余游戏时间。当前没有设备状态读取适配器，也没有可核对具体兑换的执行回执。",
};

const SESSION_STATE_LABELS: Record<string, string> = {
 none: "待机（无活动会话）",
 sleeping: "休眠中",
 playing: "游玩中",
 paused: "已暂停 / 休眠中",
 exhausted: "本次时长已用完",
 ended: "已结束",
 unknown: "状态待确认",
};

/** Translate protocol session_state enum values into Simplified Chinese UI labels. */
export function switchSessionStateLabel(state: string | null | undefined): string {
 if (typeof state !== "string" || !state.trim()) return "未上报";
 return SESSION_STATE_LABELS[state.trim()] ?? "状态待确认";
}

/** Format the latest Switch operation receipt or rejection into a Simplified Chinese summary. */
export function switchOperationResultDiagnosis(
 result: { phase?: string | null; reason?: string | null; cancelled_by?: string | null } | null | undefined,
): string | null {
 if (!result || typeof result !== "object") return null;
 if (result.cancelled_by === "parent") {
  if (result.reason === "parent_closed_faulted") {
   return "家长已关闭底层校验异常的会话，未生效时长已退回钱包。";
  }
  return result.reason === "parent_closed_exhausted"
   ? "家长已关闭已用完的免扣星会话。"
   : "家长已取消排队或提前结束。";
 }
 if (result.phase === "rejected") {
  switch (result.reason) {
   case "busy":
    return "主机回报上一会话尚未结束（繁忙），系统将在主机就绪后自动先结束旧会话，请稍后再试。";
   case "clock_untrusted":
    return "主机时钟尚未校验通过，已拒绝本次下发，请先确认主机时间同步。";
   case "stale_boot":
    return "主机重启后状态已变更，旧指令已拒绝，请重新发送。";
   case "unsupported":
    return "主机当前未处于可接收时长模式，请检查主机家长控制接管状态。";
   case "conflict":
    return "主机状态与指令序号冲突，已拒绝本次请求，请刷新状态后重试。";
   default:
    return "主机拒绝了本次指令，请刷新状态后再试。";
  }
 }
 if (result.phase === "expired") {
  return "指令在主机确认前已过期，已安全取消且未扣减时间。";
 }
 if (result.phase === "unknown") {
  if (result.reason === "enforcement_failed") {
   return "主机已收到指令，但底层家长控制写入校验失败（可能处于「今日临时解除限制」状态），时间未生效。请在主机恢复家长控制后，由家长空间关闭异常会话再重试。";
  }
  if (result.reason === "storage_failed") {
   return "主机存储写入异常，本次指令未确认生效。请在检查主机状态后由家长空间关闭异常会话再重试。";
  }
  return "指令结果待主机进一步确认，暂未重复发送。";
 }
 return null;
}

/** Return a short, kid-friendly one-line notice when Switch has a blocking issue. */
export function switchChildStatusHint(params: {
 online?: boolean | null;
 reason?: string | null;
 nativeVerified?: boolean | string | null;
 nativeError?: number | null;
 temporaryOverride?: boolean | null;
 lastResult?: { phase?: string | null; reason?: string | null } | null;
}): string {
 if (!params.online) return "";
 const faulted =
  params.temporaryOverride === true ||
  params.reason === "enforcement_failed" ||
  params.nativeVerified === false ||
  params.nativeVerified === "false" ||
  (typeof params.nativeError === "number" && params.nativeError !== 0) ||
  (params.lastResult?.phase === "unknown" &&
   (params.lastResult?.reason === "enforcement_failed" || params.lastResult?.reason === "storage_failed"));
 return faulted ? "Switch 暂时连不上，请找爸爸妈妈看一下。" : "";
}

/** Explain Switch snapshot enforcement or native timer readiness issues in Simplified Chinese. */
export function switchSnapshotNotice(params: {
 online?: boolean | null;
 sessionState?: string | null;
 reason?: string | null;
 nativeVerified?: boolean | string | null;
 nativeError?: number | null;
 temporaryOverride?: boolean | null;
 hasActiveSession?: boolean;
 includeOfflineWarning?: boolean;
}): string {
 if (!params.online && !params.includeOfflineWarning) return "";
 const prefix = params.online ? " · 注意：" : " · 离线前异常：";
 if (params.temporaryOverride === true) {
  return `${prefix}主机处于「今日临时解除限制」，底层家长控制无法接管时间，请先在 Switch 关闭临时解除限制，再执行主机恢复（r12 故障锁单靠重启无法清除）`;
 }
 if (typeof params.nativeError === "number" && params.nativeError !== 0) {
  return `${prefix}底层计时读取返回错误 ${params.nativeError}，请退出前台工具或重启 Switch 后重试`;
 }
 if (params.reason === "enforcement_failed") {
  return `${prefix}主机底层家长控制校验失败（可能处于「今日临时解除限制」或旧故障锁），请先关闭临时解除限制并执行主机恢复`;
 }
 const unverified =
  params.nativeVerified === false ||
  params.nativeVerified === "false";
 if (unverified) {
  if (params.sessionState === "unknown") {
   return `${prefix}主机 PlayGuard 处于故障锁定态或未接管，单靠重启无法清除，请唤醒主机后使用恢复脚本重新接管`;
  }
  return `${prefix}主机底层计时校验未就绪，请唤醒 Switch 回到主界面后刷新`;
 }
 if (params.online && params.sessionState === "exhausted" && !params.hasActiveSession) {
  return " · 提示：主机上一会话额度已用完，系统将在下次同步时自动发送结束指令释放主机";
 }
 return "";
}
