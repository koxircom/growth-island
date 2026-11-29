"use client";

import { useEffect, useState } from "react";
import { Bell, BellRing, Volume2 } from "lucide-react";
import { previewCountdownAlarm } from "@/lib/countdown-audio";
import { buildNativeTimerLink, detectTimerDevice, type TimerDevicePlatform } from "@/lib/native-timer";

export function NativeTimerSync({
  remainingSeconds,
  label,
  running,
  compact = false,
}: {
  remainingSeconds: number;
  label: string;
  running: boolean;
  compact?: boolean;
}) {
  const [platform, setPlatform] = useState<TimerDevicePlatform>("desktop");
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | "unsupported">("unsupported");
  const [statusText, setStatusText] = useState("");
  const [testingAlarm, setTestingAlarm] = useState(false);

  useEffect(() => {
    setPlatform(detectTimerDevice());
    if (typeof window !== "undefined" && "Notification" in window) {
      setNotifPermission(Notification.permission);
    }
  }, []);

  const link = buildNativeTimerLink(platform, Math.max(1, remainingSeconds), label);

  async function handleTestAlarm() {
    if (testingAlarm) return;
    setTestingAlarm(true);
    setStatusText("");
    try {
      const ok = await previewCountdownAlarm();
      setStatusText(
        ok
          ? "已播放一次试听闹铃！到期时会连续循环响铃并震动，直到点「停止响铃」。"
          : "当前处于静音状态或系统限制了音效，请先点击导航栏小喇叭开启声音。",
      );
    } finally {
      setTestingAlarm(false);
    }
  }

  async function handleRequestNotification() {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    try {
      const res = await Notification.requestPermission();
      setNotifPermission(res);
      if (res === "granted") {
        setStatusText("已开启系统弹窗提醒！网页在后台时也会弹出到时通知。");
      } else if (res === "denied") {
        setStatusText("系统通知权限被拒绝，可在浏览器站点设置中重新允许。");
      }
    } catch {
      setStatusText("当前浏览器不支持网页系统通知，建议使用下方系统倒计时同步。");
    }
  }

  return (
    <div className={`native-timer-box${compact ? " is-compact" : ""}`}>
      <div className="native-timer-actions">
        {running && link.url && (
          <a className="native-timer-btn" href={link.url}>
            <BellRing size={16} aria-hidden="true" />
            <span>{link.buttonLabel}</span>
          </a>
        )}
        <button type="button" className="secondary native-timer-test-btn" disabled={testingAlarm} onClick={() => void handleTestAlarm()}>
          <Volume2 size={16} aria-hidden="true" />
          <span>{testingAlarm ? "播放中…" : "试听闹铃"}</span>
        </button>
        {notifPermission === "default" && (
          <button type="button" className="secondary" onClick={() => void handleRequestNotification()}>
            <Bell size={16} aria-hidden="true" />
            <span>开启系统弹窗提醒</span>
          </button>
        )}
      </div>

      {running && <p className="small native-timer-hint">{link.hint}</p>}

      {statusText && (
        <p className="small native-timer-status" role="status">
          {statusText}
        </p>
      )}

      <details className="native-timer-guide">
        <summary>小米手机 / iPad 锁屏响铃设置指南</summary>
        <div className="native-timer-guide-body">
          <p>
            <strong>1. 小米 / 安卓手机：</strong>
            开始网页计时后，点上方的「同步到手机自带倒计时」会直接拉起小米「时钟」预填本次时长，点确认即可。锁屏或切出去刷别的应用也会由系统闹钟持续响铃。
          </p>
          <p>
            <strong>2. iPad / iPhone（仅需首次 30 秒配 1 次）：</strong>
            打开苹果自带「快捷指令」App → 点右上角「+」新建快捷指令，命名为{" "}
            <code>成长小岛倒计时</code> → 添加动作「启动计时器」→ 时长选「快捷指令输入」、单位选「分钟」→ 完成。以后开始计时后点按钮就能一键开启系统原生倒计时，锁屏照样大声响。
          </p>
          <p>
            <strong>3. 网页前台持续闹铃与亮屏保活：</strong>
            计时进行中时，本页面会自动申请保持屏幕常亮；只要停留在网页，到期后将大声循环响铃加震动（最长 90 秒），直到手动点击「停止响铃」。
          </p>
        </div>
      </details>
    </div>
  );
}
