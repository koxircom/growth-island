"use client";

import { useEffect, useState } from "react";
import { Gift, Sparkles, Star } from "lucide-react";
import { speakChildFeedback } from "@/lib/child-voice";
import { balance, type Child, type Dashboard } from "@/lib/model";
import { childRewards } from "@/lib/reward-shelf";
import {
  getPinnedWishId,
  JAR_TAP_VOICE,
  PINNED_WISH_EVENT,
  PINNED_WISH_STORAGE_KEY,
  resolveWishTarget,
  setPinnedWishId,
  starJarBreakdown,
} from "@/lib/star-jar";
import { MinecraftStar } from "./minecraft-art";
import { useTheme } from "./theme-provider";

const JAR_SLOTS: { x: number; y: number }[] = [
  { x: 56, y: 120 },
  { x: 88, y: 122 },
  { x: 118, y: 120 },
  { x: 70, y: 102 },
  { x: 102, y: 103 },
  { x: 54, y: 84 },
  { x: 86, y: 85 },
  { x: 118, y: 84 },
  { x: 70, y: 66 },
  { x: 104, y: 67 },
];

const SMALL_STAR_SLOTS: { x: number; y: number }[] = [
  { x: 44, y: 114 },
  { x: 132, y: 112 },
  { x: 48, y: 92 },
  { x: 130, y: 94 },
  { x: 90, y: 74 },
  { x: 56, y: 54 },
  { x: 118, y: 56 },
  { x: 88, y: 50 },
  { x: 72, y: 44 },
];

export function StarJarCard({
  data,
  child,
  onGoRewards,
}: {
  data: Dashboard;
  child: Child;
  onGoRewards: () => void;
}) {
  const { theme, copy } = useTheme();
  const available = balance(data, child.id);
  const jar = starJarBreakdown(available);
  const rewards = childRewards(data.rewards, child.id);
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const [shaking, setShaking] = useState(false);

  useEffect(() => {
    setPinnedId(getPinnedWishId(child.id));
    const sync = () => setPinnedId(getPinnedWishId(child.id));
    const onStorage = (e: StorageEvent) => {
      if (e.key === PINNED_WISH_STORAGE_KEY) sync();
    };
    window.addEventListener(PINNED_WISH_EVENT, sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(PINNED_WISH_EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, [child.id]);

  const wish = resolveWishTarget(data.rewards, child.id, available, pinnedId);

  function tapJar() {
    setShaking(false);
    requestAnimationFrame(() => setShaking(true));
    speakChildFeedback(JAR_TAP_VOICE);
    setTimeout(() => setShaking(false), 650);
  }

  const fillHeight = Math.round((jar.fillPercent / 100) * 86);
  const fillTop = 132 - fillHeight;
  const isMc = theme === "minecraft";

  return (
    <section className="panel star-jar-card" aria-label={`${child.nickname}的${copy.starJarTitle}`}>
      <div className="panel-heading star-jar-head">
        <h3>
          {isMc ? <MinecraftStar size={18} /> : <Sparkles size={18} aria-hidden="true" />}
          {copy.starJarTitle}
        </h3>
        <span className="star-jar-total">{jar.total} 星</span>
      </div>

      <button
        type="button"
        className={`star-jar-button${shaking ? " is-shaking" : ""}`}
        aria-label={`轻点摇一摇${copy.starJarTitle}，听听鼓励`}
        onClick={tapJar}
      >
        <svg viewBox="0 0 180 152" width="180" height="152" aria-hidden="true">
          {isMc ? (
            <>
              <rect x="28" y="24" width="124" height="114" fill="#8f5b28" stroke="#3c2610" strokeWidth="4" />
              <rect x="34" y="30" width="112" height="18" fill="#b47838" />
              <rect x="34" y="48" width="112" height="84" fill="#1e293b" opacity="0.14" />
              {fillHeight > 0 && (
                <rect x="36" y={Math.max(50, fillTop)} width="108" height={Math.min(82, fillHeight)} fill="#fef08a" opacity="0.52" />
              )}
              <rect x="26" y="46" width="128" height="6" fill="#3c2610" />
              <rect x="82" y="42" width="16" height="14" fill="#e5e7eb" stroke="#3c2610" strokeWidth="2" />
            </>
          ) : (
            <>
              <defs>
                <clipPath id={`jar-clip-${child.id}`}>
                  <rect x="36" y="34" width="108" height="102" rx="22" />
                </clipPath>
                <linearGradient id={`jar-glow-${child.id}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#fde68a" stopOpacity="0.55" />
                  <stop offset="100%" stopColor="#f59e0b" stopOpacity="0.22" />
                </linearGradient>
              </defs>
              <rect x="56" y="12" width="68" height="16" rx="5" fill="#d9b27a" stroke="#b08850" strokeWidth="2" />
              <rect x="48" y="26" width="84" height="10" rx="5" fill="#e9f2ee" stroke="#9ebbb0" strokeWidth="2" />
              <rect x="34" y="32" width="112" height="106" rx="24" fill="#f7fbf9" stroke="#8fb3a5" strokeWidth="3" />
              <g clipPath={`url(#jar-clip-${child.id})`}>
                {fillHeight > 0 && (
                  <rect x="36" y={fillTop} width="108" height={fillHeight + 6} fill={`url(#jar-glow-${child.id})`} />
                )}
              </g>
              <path d="M46 48v64" stroke="#ffffff" strokeWidth="4" strokeLinecap="round" opacity="0.7" />
            </>
          )}

          {/* 10-star big gems */}
          {Array.from({ length: jar.visualGems }, (_, i) => {
            const slot = JAR_SLOTS[i % JAR_SLOTS.length];
            return isMc ? (
              <g key={`g-${i}`} transform={`translate(${slot.x - 8}, ${slot.y - 8})`}>
                <rect x="2" y="2" width="12" height="12" fill="#22d3ee" stroke="#0e7490" strokeWidth="1.5" />
                <rect x="4" y="4" width="5" height="5" fill="#cffafe" />
              </g>
            ) : (
              <g key={`g-${i}`} transform={`translate(${slot.x}, ${slot.y})`}>
                <polygon points="0,-10 9,-2 6,9 -6,9 -9,-2" fill="#38bdf8" stroke="#0284c7" strokeWidth="1.5" />
                <polygon points="0,-7 5,-1 0,5 -5,-1" fill="#bae6fd" opacity="0.85" />
              </g>
            );
          })}

          {/* 1-star small stars */}
          {Array.from({ length: jar.smallStars }, (_, i) => {
            const slot = SMALL_STAR_SLOTS[i % SMALL_STAR_SLOTS.length];
            return isMc ? (
              <rect key={`s-${i}`} x={slot.x - 4} y={slot.y - 4} width="8" height="8" fill="#fbbf24" stroke="#b45309" strokeWidth="1.2" />
            ) : (
              <path
                key={`s-${i}`}
                d="M0,-6 L1.8,-1.8 L6,-1.8 L2.6,1 L3.8,5.4 L0,2.8 L-3.8,5.4 L-2.6,1 L-6,-1.8 L-1.8,-1.8 Z"
                transform={`translate(${slot.x}, ${slot.y})`}
                fill="#fbbf24"
                stroke="#b45309"
                strokeWidth="0.9"
              />
            );
          })}
        </svg>
        <span className="star-jar-tap-hint">点一点摇摇{isMc ? "宝箱" : "罐子"}</span>
      </button>

      <p className="star-jar-breakdown">
        {jar.total === 0 ? (
          copy.starJarEmpty
        ) : (
          <>
            <strong>{jar.bigGems}</strong> 颗大宝石(10星) + <strong>{jar.smallStars}</strong> 颗小星星
            {jar.overflowGems > 0 && `（另存 ${jar.overflowGems} 颗满格宝石）`}
          </>
        )}
      </p>

      {wish && (
        <div className="wish-goal-box">
          <div className="wish-goal-head">
            <span className="wish-goal-label">
              <Gift size={14} aria-hidden="true" />
              {copy.wishTitle}：<strong>{wish.reward.name}</strong>
            </span>
            <span className="wish-goal-cost">
              {isMc ? <MinecraftStar size={12} /> : <Star size={12} fill="currentColor" aria-hidden="true" />}
              {wish.reward.cost}
            </span>
          </div>
          <div className="progress-track wish-goal-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={wish.progressPct}>
            <i style={{ width: `${wish.progressPct}%`, background: wish.ready ? "#e9b308" : child.color }} />
          </div>
          <div className="wish-goal-foot">
            <span>
              {wish.ready ? "星星够啦，可以去兑换 ✨" : `还差 ${wish.gap} 颗星就攒够了`}
            </span>
            <button type="button" className="secondary wish-go-btn" onClick={onGoRewards}>
              {copy.rewardsLinkLabel}
            </button>
          </div>
          {rewards.length > 1 && (
            <label className="wish-picker">
              <span>换个目标</span>
              <select
                aria-label="选择心愿小目标"
                value={wish.isPinned ? wish.reward.id : ""}
                onChange={(e) => {
                  const next = e.target.value || null;
                  setPinnedWishId(child.id, next);
                  setPinnedId(next);
                }}
              >
                <option value="">自动挑最近的小愿望</option>
                {rewards.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}（{r.cost} 星）
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
    </section>
  );
}
