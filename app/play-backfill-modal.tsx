"use client";
import { useEffect, useId, useRef, useState } from "react";
import { Check, Clock, History, Sliders, X } from "lucide-react";
import { ChildAvatar } from "./child-photo";
import { RuleSpeaker } from "./rule-speaker";
import { balance, type Child, type Dashboard } from "@/lib/model";
import { requestTime } from "@/lib/review-display";
import {
  BACKFILL_HELP_VOICE,
  formatPlayRate,
  PLAY_ACTIVITY_ORDER,
  PLAY_DURATION_PRESETS,
  playDurationSeconds,
  previewChildPlayCharge,
  resolvedPlayRates,
  type PlayActivityType,
  type PlayAgreementRate,
  type PlayChargePreview,
} from "@/lib/play-agreement";

type Mutate = (action: string, payload: Record<string, unknown>) => Promise<any>;

export function PlayChargeSummaryCard({
  child,
  deviceLabel,
  preview,
  compact = false,
}: {
  child: Child;
  deviceLabel: string;
  preview: PlayChargePreview;
  compact?: boolean;
}) {
  const reqMins = Math.round(preview.requestedSeconds / 60);
  const invTotalMins = Math.floor(preview.availableInventorySeconds / 60);
  const invUsedMins = Math.floor(preview.inventoryUsedSeconds / 60);
  const invRemSecs = preview.inventoryUsedSeconds % 60;
  const shortMins = Math.ceil(preview.shortfallSeconds / 60);
  return (
    <div className={`play-charge-preview${compact ? " is-compact" : ""}`}>
      <div className="play-charge-head">
        <span className="play-charge-child">
          <ChildAvatar child={child} size={24} />
          <strong>{child.nickname}</strong>
        </span>
        <span className={`play-cost-badge${preview.starsCost > 0 ? " is-stars" : " is-inventory"}`}>
          {preview.starsCost > 0 ? `扣 ${preview.starsCost} ★` : "库存充足 · 0 ★"}
        </span>
      </div>
      <div className="play-charge-lines">
        {preview.availableInventorySeconds > 0 || invUsedMins > 0 ? (
          <p>
            {deviceLabel}库存：现有 {invTotalMins} 分钟 → 本次先扣{" "}
            <strong>
              {invUsedMins > 0 ? `${invUsedMins} 分钟` : `${invRemSecs} 秒`}
            </strong>
          </p>
        ) : (
          <p>{deviceLabel}暂无时间库存（0 分钟）</p>
        )}
        <p>
          {preview.shortfallSeconds > 0 ? (
            <>
              不足 {shortMins} 分钟（共 {reqMins} 分钟）→ 自动扣{" "}
              <strong>{preview.starsCost} 颗星</strong>（{preview.currentStars} →{" "}
              {preview.remainingStars} 颗）
              {preview.surplusSeconds > 0 && (
                <>（自动兑 {Math.floor(preview.grantSeconds / 60)} 分钟，余 {Math.floor(preview.surplusSeconds / 60)} 分{preview.surplusSeconds % 60 ? `${preview.surplusSeconds % 60}秒` : ""}存回余额）</>
              )}
            </>
          ) : (
            <>全部用库存抵扣，不扣星星（当前 {preview.currentStars} 颗）</>
          )}
        </p>
        {!preview.affordable && (
          <p className="error" role="status">
            星星不足（当前 {preview.currentStars} 颗，需要 {preview.starsCost} 颗）
          </p>
        )}
      </div>
    </div>
  );
}

export function PlayBackfillDialog({
  data,
  initialChildId,
  initialActivityType = "tablet",
  initialDeviceId = null,
  initialDeviceName,
  parentUnlocked = false,
  busy,
  mutate,
  close,
}: {
  data: Dashboard;
  initialChildId: string;
  initialActivityType?: PlayActivityType;
  initialDeviceId?: string | null;
  initialDeviceName?: string;
  parentUnlocked?: boolean;
  busy: boolean;
  mutate: Mutate;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("gi-voice-dismiss"));
    const el = ref.current;
    if (el && !el.open) el.showModal();
  }, []);

  const rates = resolvedPlayRates(data);
  const safeInitialActivity: PlayActivityType = initialActivityType === "game" ? "switch" : initialActivityType;
  const [targetMode, setTargetMode] = useState<string>(initialChildId || data.children[0]?.id || "");
  const [activityType, setActivityType] = useState<PlayActivityType>(safeInitialActivity);
  const [deviceId, setDeviceId] = useState<string | null>(initialDeviceId);
  const [minutes, setMinutes] = useState(() => {
    const initial = rates.find((r) => r.activity_type === safeInitialActivity) || rates[0];
    return String(initial?.default_minutes || 45);
  });
  const [reason, setReason] = useState("");
  const [approveNow, setApproveNow] = useState(false);
  const [localError, setLocalError] = useState("");

  const activeRate = rates.find((r) => r.activity_type === activityType) || rates[0];
  const effectiveDeviceId = deviceId ?? activeRate.device_id;
  const effectiveLabel =
    deviceId && initialDeviceName && deviceId === initialDeviceId
      ? initialDeviceName
      : activeRate.label;
  const requestedSeconds = playDurationSeconds(minutes);
  const targetChildren =
    targetMode === "__both__" && data.children.length > 1
      ? data.children
      : data.children.filter((c) => c.id === targetMode).slice(0, 1);

  const previews = requestedSeconds
    ? targetChildren.map((c) => ({
        child: c,
        preview: previewChildPlayCharge(data, c.id, requestedSeconds, {
          ...activeRate,
          device_id: effectiveDeviceId,
        }),
      }))
    : [];
  const allAffordable = previews.every((p) => p.preview.affordable);

  return (
    <dialog ref={ref} onCancel={close} className="dialog play-backfill-dialog" aria-labelledby={titleId}>
      <div className="dialog-heading">
        <div className="dialog-heading-title">
          <h2 id={titleId}>
            <History size={20} /> 补记已玩时间
          </h2>
          <RuleSpeaker label="补记时间" text={BACKFILL_HELP_VOICE} />
        </div>
        <button type="button" aria-label="关闭" className="icon-button" onClick={close}>
          <X />
        </button>
      </div>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const secs = playDurationSeconds(minutes);
          if (!secs) {
            setLocalError("请输入 1 到 180 之间的整数分钟。");
            return;
          }
          if (!targetChildren.length) {
            setLocalError("请选择要补记的孩子。");
            return;
          }
          if (approveNow && parentUnlocked && !allAffordable) {
            setLocalError("有孩子的星星余额不足，暂不能立即确认扣减，可先提交给家长待确认。");
            return;
          }
          setLocalError("");
          const result = await mutate("time_backfill_submit", {
            child_ids: targetChildren.map((c) => c.id),
            activity_type: activityType,
            device_id: effectiveDeviceId || null,
            minutes: Math.round(secs / 60),
            reason: reason.trim(),
            approve_now: approveNow && parentUnlocked,
          });
          if (result) close();
        }}
      >
        <div className="field">
          <span>哪个孩子玩了</span>
          <nav className="child-quick-switch timer-child-switch" aria-label="选择补记孩子">
            {data.children.map((c) => (
              <button
                type="button"
                key={c.id}
                aria-pressed={targetMode === c.id}
                disabled={busy}
                onClick={() => setTargetMode(c.id)}
              >
                <ChildAvatar child={c} size={24} />
                <span>{c.nickname}</span>
              </button>
            ))}
            {data.children.length > 1 && (
              <button
                type="button"
                aria-pressed={targetMode === "__both__"}
                disabled={busy}
                onClick={() => setTargetMode("__both__")}
              >
                <span>两个孩子一起</span>
              </button>
            )}
          </nav>
        </div>

        <div className="field">
          <span>玩了哪一项</span>
          <div className="play-activity-grid">
            {rates.map((rate) => (
              <button
                type="button"
                key={rate.activity_type}
                className={activityType === rate.activity_type && !initialDeviceName ? "selected" : activityType === rate.activity_type ? "selected" : ""}
                disabled={busy}
                onClick={() => {
                  setActivityType(rate.activity_type);
                  setDeviceId(rate.device_id);
                  setMinutes(String(rate.default_minutes));
                  setLocalError("");
                }}
              >
                <strong>{rate.label}</strong>
                <small>{formatPlayRate(rate)}</small>
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <span>刚才玩了多久</span>
          <div className="duration-options">
            {PLAY_DURATION_PRESETS.map((n) => (
              <button
                type="button"
                key={n}
                className={minutes === String(n) ? "selected" : ""}
                disabled={busy}
                onClick={() => {
                  setMinutes(String(n));
                  setLocalError("");
                }}
              >
                {n} 分钟
              </button>
            ))}
            <label>
              自定{" "}
              <input
                aria-label="补记分钟数"
                type="number"
                min="1"
                max="180"
                step="1"
                value={minutes}
                onChange={(e) => {
                  setMinutes(e.target.value);
                  setLocalError("");
                }}
              />{" "}
              分钟
            </label>
          </div>
        </div>

        <label className="field">
          <span>备注（可选，例如玩了什么）</span>
          <input
            maxLength={300}
            placeholder="例如：刚才在平板玩了我的世界"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>

        {previews.length > 0 && (
          <div className={`play-charge-grid${previews.length > 1 ? " is-dual" : ""}`}>
            {previews.map(({ child, preview }) => (
              <PlayChargeSummaryCard
                key={child.id}
                child={child}
                deviceLabel={effectiveLabel}
                preview={preview}
                compact
              />
            ))}
          </div>
        )}

        <p className="small">
          默认提交到「待确认」，家长确认后才会优先从{effectiveLabel}余额扣，不足部分按{" "}
          {formatPlayRate(activeRate)} 自动扣星星，并在使用记录里标为「补记」。
        </p>

        {parentUnlocked && (
          <label className="check-label">
            <input
              type="checkbox"
              checked={approveNow}
              onChange={(e) => setApproveNow(e.target.checked)}
            />
            <span>家长已解锁：跳过待确认，立即确认补记并扣除</span>
          </label>
        )}

        {localError && (
          <p className="error" role="alert">
            {localError}
          </p>
        )}

        <div className="dialog-actions">
          <button type="button" className="secondary" disabled={busy} onClick={close}>
            取消
          </button>
          <button
            type="submit"
            className="primary"
            disabled={busy || !requestedSeconds || (approveNow && parentUnlocked && !allAffordable)}
          >
            <Check size={17} />
            {approveNow && parentUnlocked ? "立即确认并补记" : "提交补记等家长确认"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function TimeBackfillReview({
  data,
  busy,
  mutate,
}: {
  data: Dashboard;
  busy: boolean;
  mutate: Mutate;
}) {
  const pending = (data.time_backfill_requests || []).filter((r) => r.status === "pending");
  if (!pending.length) return null;

  return (
    <section className="backfill-review-section" aria-label="补记时间审核">
      <h3>补记已玩时间确认</h3>
      {pending.map((r) => {
        const child = data.children.find((c) => c.id === r.child_id);
        const mins = Math.max(1, Math.round(r.duration_seconds / 60));
        const preview = previewChildPlayCharge(data, r.child_id, r.duration_seconds, {
          stars_per_unit: r.stars_per_unit,
          unit_minutes: r.unit_minutes,
          device_id: r.device_id,
        });
        const invUsedMins = Math.floor(preview.inventoryUsedSeconds / 60);
        return (
          <div className="review-row" key={r.id}>
            <div>
              <h3>
                {child?.nickname || "孩子"} · {r.activity_label} {mins} 分钟{" "}
                <span className="status-pill is-backfill">补记</span>
              </h3>
              <p>申请于 {requestTime(r.created_at, data.family.timezone)}</p>
              {r.reason && <p>说明：{r.reason}</p>}
              <p>
                预计扣除：{invUsedMins > 0 ? `库存 ${invUsedMins} 分钟` : "无库存"}
                {preview.starsCost > 0
                  ? ` + 自动扣 ${preview.starsCost} 颗星（当前 ${preview.currentStars} 颗）`
                  : " · 扣 0 颗星"}
              </p>
              {!preview.affordable && (
                <p className="error">
                  当前星星不足（需 {preview.starsCost} 颗，现有 {preview.currentStars} 颗），暂不能确认通过。
                </p>
              )}
            </div>
            <button
              className="secondary"
              disabled={busy}
              onClick={() => mutate("time_backfill_review", { id: r.id, approve: false })}
            >
              暂不确认
            </button>
            <button
              className="primary"
              disabled={busy || !preview.affordable}
              onClick={() => mutate("time_backfill_review", { id: r.id, approve: true })}
            >
              确认补记并扣除
            </button>
          </div>
        );
      })}
    </section>
  );
}

export function PlayAgreementRateSettings({
  data,
  busy,
  mutate,
}: {
  data: Dashboard;
  busy: boolean;
  mutate: Mutate;
}) {
  const initial = resolvedPlayRates(data);
  const [draft, setDraft] = useState<PlayAgreementRate[]>(initial);
  const [savedNotice, setSavedNotice] = useState("");
  const [formError, setFormError] = useState("");

  useEffect(() => {
    setDraft(resolvedPlayRates(data));
  }, [data.play_agreement_rates, data.devices]);

  const devices = data.devices || [];

  const updateRow = (
    type: PlayActivityType,
    patch: Partial<PlayAgreementRate>,
  ) => {
    setSavedNotice("");
    setFormError("");
    setDraft((prev) =>
      prev.map((row) =>
        row.activity_type === type ? { ...row, ...patch } : row,
      ),
    );
  };

  return (
    <section className="panel play-rate-settings" aria-label="娱乐约定扣星标准">
      <div className="panel-heading">
        <div>
          <h2>
            <Sliders size={20} /> 娱乐约定与平板扣星设置
          </h2>
          <p className="muted">
            设置平板、Switch、电视机的默认时长和每分钟扣星比例。开始计时或确认补记时，优先扣除绑定设备的时间库存，不足部分按此比例自动扣星星。
          </p>
        </div>
      </div>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          for (const row of draft) {
            if (
              !row.label.trim() ||
              !Number.isInteger(Number(row.stars_per_unit)) ||
              Number(row.stars_per_unit) < 1 ||
              Number(row.stars_per_unit) > 100 ||
              !Number.isInteger(Number(row.unit_minutes)) ||
              Number(row.unit_minutes) < 1 ||
              Number(row.unit_minutes) > 180 ||
              !Number.isInteger(Number(row.default_minutes)) ||
              Number(row.default_minutes) < 1 ||
              Number(row.default_minutes) > 180
            ) {
              setFormError(`请检查「${row.label || row.activity_type}」的数字范围（星星 1–100，分钟 1–180）。`);
              return;
            }
          }
          setFormError("");
          const res = await mutate("play_rates_save", {
            rates: draft.map((r) => ({
              activity_type: r.activity_type,
              label: r.label.trim(),
              stars_per_unit: Number(r.stars_per_unit),
              unit_minutes: Number(r.unit_minutes),
              default_minutes: Number(r.default_minutes),
              device_id: r.device_id || null,
            })),
          });
          if (res) setSavedNotice("娱乐约定扣星标准已保存。");
        }}
      >
        <div className="play-rates-table">
          {draft.map((row) => (
            <div className="play-rate-row" key={row.activity_type}>
              <div className="play-rate-head">
                <strong>{row.label}</strong>
                <small>{formatPlayRate(row)} · 默认 {row.default_minutes} 分钟</small>
              </div>
              <div className="play-rate-inputs">
                <label className="field">
                  <span>每多少分钟</span>
                  <input
                    type="number"
                    min="1"
                    max="180"
                    value={row.unit_minutes}
                    onChange={(e) =>
                      updateRow(row.activity_type, { unit_minutes: Number(e.target.value) || 1 })
                    }
                  />
                </label>
                <label className="field">
                  <span>扣几颗星</span>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={row.stars_per_unit}
                    onChange={(e) =>
                      updateRow(row.activity_type, { stars_per_unit: Number(e.target.value) || 1 })
                    }
                  />
                </label>
                <label className="field">
                  <span>默认时长（分）</span>
                  <input
                    type="number"
                    min="1"
                    max="180"
                    value={row.default_minutes}
                    onChange={(e) =>
                      updateRow(row.activity_type, { default_minutes: Number(e.target.value) || 1 })
                    }
                  />
                </label>
                <label className="field">
                  <span>优先抵扣设备库存</span>
                  <select
                    value={row.device_id || ""}
                    onChange={(e) =>
                      updateRow(row.activity_type, { device_id: e.target.value || null })
                    }
                  >
                    <option value="">不扣库存，直接扣星</option>
                    {devices.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                        {!d.active ? "（已停用）" : ""}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          ))}
        </div>
        {formError && <p className="error" role="alert">{formError}</p>}
        {savedNotice && <p className="notice" role="status">{savedNotice}</p>}
        <div className="button-row" style={{ marginTop: 14 }}>
          <button type="submit" className="primary" disabled={busy}>
            <Clock size={17} /> 保存娱乐约定标准
          </button>
        </div>
      </form>
    </section>
  );
}
