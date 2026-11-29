"use client";

import {Check, Sparkles, Star} from "lucide-react";
import {type Child, type Dashboard, offsetDay} from "@/lib/model";
import {
  SAVINGS_ARRIVED_VOICE,
  SAVINGS_TIERS,
  SAVINGS_VAULT_VOICE,
  weeklySavingsPreview,
} from "@/lib/savings-interest";
import {MinecraftStar} from "./minecraft-art";
import {RuleSpeaker} from "./rule-speaker";
import {useTheme} from "./theme-provider";

export function SavingsVaultCard({
  data,
  child,
  today,
  compact = false,
}: {
  data: Dashboard;
  child: Child;
  today: string;
  compact?: boolean;
}) {
  const {theme, copy} = useTheme();
  const preview = weeklySavingsPreview(data, child.id, today);
  if (!preview.enabled && !preview.effectiveNextWeek && !preview.recentPayout) return null;

  const badgeText =
    preview.effectiveNextWeek && !preview.enabled
      ? "下周一生效"
      : preview.daysRemaining === 0
        ? `明早周一 发 +${preview.projectedAward} 星`
        : `下周一（${preview.payoutDay.slice(5)}）发 +${preview.projectedAward} 星`;

  let currentTierIndex = -1;
  for (let idx = SAVINGS_TIERS.length - 1; idx >= 0; idx--) {
    if (preview.projectedAverage >= SAVINGS_TIERS[idx].threshold) {
      currentTierIndex = idx;
      break;
    }
  }
  const currentTier = currentTierIndex >= 0 ? SAVINGS_TIERS[currentTierIndex] : null;
  const progressPct = Math.min(100, Math.max(0, Math.round((preview.projectedAverage / 100) * 1000) / 10));

  const payoutChartDay = preview.recentPayout?.period_day
    ? offsetDay(preview.recentPayout.period_day, 7).slice(5)
    : "";

  return (
    <section
      className={`panel savings-vault-card${compact ? " is-compact" : ""}`}
      aria-label={`${child.nickname}的${copy.vaultTitle}`}
    >
      <div className="savings-vault-head">
        <div className="savings-vault-title">
          {theme === "minecraft" ? <MinecraftStar size={18} /> : <Sparkles size={18} aria-hidden="true" />}
          <strong>{copy.vaultTitle}</strong>
          <RuleSpeaker label={copy.vaultTitle} text={SAVINGS_VAULT_VOICE} />
        </div>
      </div>

      {!preview.visible ? (
        <p className="small">解锁后可查看本周存星利息进度。</p>
      ) : (
        <>
          {preview.recentPayout && (
            <div className="savings-section is-settled" role="status">
              <div className="savings-section-head">
                <span className="savings-tag is-settled">上周已入账</span>
                <RuleSpeaker label="存星利息到账" text={SAVINGS_ARRIVED_VOICE} />
              </div>
              <div className="savings-settled-main">
                {theme === "minecraft" ? <MinecraftStar size={15} /> : <Star size={15} fill="currentColor" aria-hidden="true" />}
                <span>
                  <strong>+{preview.recentPayout.amount} 颗存星利息</strong>
                  {payoutChartDay ? `（已计入图表 ${payoutChartDay} 周一）` : ""}
                </span>
              </div>
              {preview.recentPayout.reason && (
                <p className="savings-settled-note">{preview.recentPayout.reason}</p>
              )}
            </div>
          )}

          <div className="savings-section is-pending">
            <div className="savings-section-head">
              <span className="savings-tag is-pending">本周待发</span>
              <span className="savings-vault-badge">{badgeText}</span>
            </div>

            <p className="savings-active-summary">
              {currentTier ? (
                <>
                  当前命中 <strong>{currentTier.threshold}星档 → +{currentTier.award} 星</strong>
                  <span className="savings-no-stack">（仅按最高一档，不累加）</span>
                </>
              ) : (
                <>
                  当前日均未满 <strong>20 星</strong> 起步档
                  <span className="savings-no-stack">（满 20 星即享 +1 星，不累加）</span>
                </>
              )}
            </p>

            <p className="savings-vault-metrics">
              本周日均余额 <strong>{preview.projectedAverage}</strong> 星 · 当前{" "}
              <strong>{preview.currentBalance}</strong> 星
            </p>

            <div
              className="savings-progress-track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.min(100, Math.round(preview.projectedAverage))}
              aria-label="本周存星利息进度"
            >
              <i style={{width: `${progressPct}%`}} />
            </div>

            <div className="savings-tiers" aria-label="存星利息档位">
              {SAVINGS_TIERS.map((tier, idx) => {
                const isPassed = idx < currentTierIndex;
                const isCurrent = idx === currentTierIndex;
                const stateClass = isCurrent ? " is-current" : isPassed ? " is-passed" : "";
                const subLabel = isCurrent ? "当前命中" : isPassed ? "已跨过" : "待解锁";
                return (
                  <div key={tier.threshold} className={`savings-tier${stateClass}`}>
                    <span className="savings-tier-label">
                      {isPassed && <Check size={11} aria-hidden="true" />}
                      {tier.threshold}星
                    </span>
                    <strong>+{tier.award}</strong>
                    <small>{subLabel}</small>
                  </div>
                );
              })}
            </div>

            <p className="small savings-vault-tip">
              {preview.effectiveNextWeek && !preview.enabled
                ? `新规则将从下周一（${preview.payoutDay.slice(5)}）起开始累计本周日均利息。`
                : preview.daysRemaining === 0
                  ? preview.projectedAward > 0
                    ? `今晚保持当前星星，明早周一就能领到 +${preview.projectedAward} 颗存星利息！`
                    : `今晚或下周攒到日均 ${SAVINGS_TIERS[0].threshold} 星以上，周一就能开始领利息哦！`
                  : preview.nextTier
                    ? `继续攒星，本周日均达到 ${preview.nextTier.threshold} 星可升至 +${preview.nextTier.award} 颗存星利息！`
                    : "太棒啦！已达到最高档，下周一可领满 +6 颗存星利息！"}
            </p>
          </div>
        </>
      )}
    </section>
  );
}
