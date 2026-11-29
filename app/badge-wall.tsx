"use client";

import { useEffect, useState } from "react";
import { Award, ChevronDown, ChevronUp, Plus, Sparkles, Star, Trophy, Volume2, X } from "lucide-react";
import { BADGE_UNLOCKED_VOICE, computeChildBadges, detectNewlyUnlockedBadges, type IslandBadge } from "@/lib/badges";
import { speakChildFeedback } from "@/lib/child-voice";
import { CUSTOM_BADGE_AWARDED_VOICE, findCustomBadgeTemplate } from "@/lib/custom-badges";
import { newestFirst, type Child, type ChildCustomBadge, type Dashboard } from "@/lib/model";
import { CustomBadgeArt, CustomBadgeRankTag } from "./custom-badge-art";
import { MinecraftStar } from "./minecraft-art";
import { useTheme } from "./theme-provider";

function BadgeSymbol({ badge, isMc }: { badge: IslandBadge; isMc: boolean }) {
  const locked = !badge.unlocked;
  if (isMc) {
    const color =
      locked
        ? "#94a3b8"
        : badge.category === "vault"
          ? "#eab308"
          : badge.category === "streak"
            ? "#a855f7"
            : "#22c55e";
    return (
      <span className={`badge-orb is-${badge.category} is-mc${locked ? " is-locked" : ""}`} aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden="true">
          <rect x="1" y="1" width="14" height="14" fill={locked ? "#cbd5e1" : "#fef9c3"} stroke={color} strokeWidth="2" />
          <rect x="5" y="5" width="6" height="6" fill={color} />
          <rect x="6" y="6" width="2" height="2" fill="#ffffff" opacity={locked ? 0.3 : 0.85} />
        </svg>
      </span>
    );
  }
  return (
    <span className={`badge-orb is-${badge.category}${locked ? " is-locked" : ""}`} aria-hidden="true">
      {badge.category === "vault" ? (
        <Sparkles size={16} />
      ) : badge.category === "streak" ? (
        <Award size={16} />
      ) : (
        <Trophy size={16} />
      )}
    </span>
  );
}

export function BadgeWall({
  data,
  child,
  today,
  compact = false,
  allowCelebration = true,
  onAwardCustomBadge,
}: {
  data: Dashboard;
  child: Child;
  today: string;
  compact?: boolean;
  allowCelebration?: boolean;
  onAwardCustomBadge?: () => void;
}) {
  const { theme, copy } = useTheme();
  const isMc = theme === "minecraft";
  const result = computeChildBadges(data, child.id, today);
  const customBadges: ChildCustomBadge[] = newestFirst(
    (data.custom_badges || []).filter((b) => b.child_id === child.id),
    (b) => b.created_at,
  );
  const [expanded, setExpanded] = useState(!compact);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newlyUnlocked, setNewlyUnlocked] = useState<IslandBadge[]>([]);

  const unlockedKey = result.badges
    .filter((b) => b.unlocked)
    .map((b) => b.id)
    .join(",");

  useEffect(() => {
    if (!result.visible || !allowCelebration) return;
    const unlockedIds = unlockedKey ? unlockedKey.split(",") : [];
    const freshIds = detectNewlyUnlockedBadges(child.id, unlockedIds);
    if (freshIds.length > 0) {
      const fresh = result.badges.filter((b) => freshIds.includes(b.id));
      setNewlyUnlocked(fresh);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [child.id, unlockedKey, result.visible, allowCelebration]);

  if (!result.visible) return null;

  const shownBadges = expanded ? result.badges : result.badges.slice(0, 6);
  const selectedCustom = selectedId?.startsWith("custom:")
    ? customBadges.find((b) => `custom:${b.id}` === selectedId) || null
    : null;
  const activeBadge = selectedCustom
    ? null
    : result.badges.find((b) => b.id === selectedId) ||
      (customBadges.length ? null : result.badges.find((b) => b.unlocked) || result.badges[0]);
  const fallbackCustom = !selectedCustom && !activeBadge && customBadges.length ? customBadges[0] : null;
  const displayCustom = selectedCustom || fallbackCustom;

  const formatAwardDate = (iso: string) => {
    try {
      return new Intl.DateTimeFormat("zh-CN", {
        timeZone: data.family.timezone,
        month: "numeric",
        day: "numeric",
      }).format(new Date(iso));
    } catch {
      return iso.slice(0, 10);
    }
  };

  return (
    <section className={`panel badge-wall${compact ? " is-compact" : ""}`} aria-label={`${child.nickname}的${copy.badgeWallTitle}`}>
      <div className="badge-wall-head">
        <div>
          <h3>
            {isMc ? <MinecraftStar size={18} variant="diamond" /> : <Trophy size={18} aria-hidden="true" />}
            {copy.badgeWallTitle}
          </h3>
          <p className="small">{copy.badgeWallSub}</p>
        </div>
        <div className="badge-wall-head-actions">
          <span className="badge-count-pill">
            {customBadges.length > 0
              ? `专属 ${customBadges.length} · 成就 ${result.unlockedCount}/${result.totalCount}`
              : `已点亮 ${result.unlockedCount} / ${result.totalCount}`}
          </span>
          {onAwardCustomBadge && (
            <button type="button" className="secondary badge-award-btn" onClick={onAwardCustomBadge}>
              <Plus size={14} aria-hidden="true" />
              颁发徽章
            </button>
          )}
        </div>
      </div>

      {newlyUnlocked.length > 0 && (
        <div className="badge-celebration" role="status">
          <Sparkles size={16} aria-hidden="true" />
          <span>
            新解锁成就：
            <strong>{newlyUnlocked.map((b) => (isMc ? b.minecraftTitle : b.islandTitle)).join("、")}</strong>
          </span>
          <button
            type="button"
            className="icon-button"
            aria-label="播放徽章祝福语音"
            onClick={() => speakChildFeedback(BADGE_UNLOCKED_VOICE)}
          >
            <Volume2 size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="收起新成就提醒"
            onClick={() => setNewlyUnlocked([])}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      )}

      {customBadges.length > 0 && (
        <div className="custom-badge-section">
          <div className="custom-badge-section-head">
            <span className="small">专属成长徽章（家长特别颁发）</span>
          </div>
          <div className="badge-grid custom-badge-grid" role="list">
            {customBadges.map((b) => {
              const keyId = `custom:${b.id}`;
              const isSelected = displayCustom?.id === b.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  role="listitem"
                  aria-pressed={isSelected}
                  className={`badge-card is-unlocked custom-badge-card is-rank-${b.rank}${isSelected ? " is-selected" : ""}`}
                  onClick={() => {
                    setSelectedId(keyId);
                    if (allowCelebration) {
                      speakChildFeedback(CUSTOM_BADGE_AWARDED_VOICE);
                    }
                  }}
                >
                  <CustomBadgeRankTag rank={b.rank} />
                  <CustomBadgeArt badgeKey={b.badge_key} isMc={isMc} size={30} />
                  <strong>{b.title}</strong>
                  <small>
                    <Star size={11} aria-hidden="true" /> +{b.stars} 星
                  </small>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="badge-grid" role="list">
        {shownBadges.map((badge) => {
          const title = isMc ? badge.minecraftTitle : badge.islandTitle;
          const isSelected = activeBadge?.id === badge.id;
          return (
            <button
              key={badge.id}
              type="button"
              role="listitem"
              aria-pressed={isSelected}
              className={`badge-card${badge.unlocked ? " is-unlocked" : " is-locked"}${isSelected ? " is-selected" : ""}`}
              onClick={() => {
                setSelectedId(badge.id);
                if (badge.unlocked && allowCelebration) {
                  speakChildFeedback(BADGE_UNLOCKED_VOICE);
                }
              }}
            >
              <BadgeSymbol badge={badge} isMc={isMc} />
              <strong>{title}</strong>
              <small>{badge.progressText}</small>
            </button>
          );
        })}
      </div>

      {displayCustom ? (
        <div className="badge-detail-bar" role="status">
          <div>
            <strong>
              [{displayCustom.rank}] {displayCustom.title}
            </strong>
            <span>
              {findCustomBadgeTemplate(displayCustom.badge_key).name} ·{" "}
              {displayCustom.note?.trim()
                ? displayCustom.note
                : `家长特别颁发的 ${displayCustom.rank} 级成长纪念`}
            </span>
          </div>
          <span className="badge-state-tag is-unlocked">
            +{displayCustom.stars} 星星 · {formatAwardDate(displayCustom.created_at)}
          </span>
        </div>
      ) : (
        activeBadge && (
          <div className="badge-detail-bar" role="status">
            <div>
              <strong>{isMc ? activeBadge.minecraftTitle : activeBadge.islandTitle}</strong>
              <span>{isMc ? activeBadge.minecraftDesc : activeBadge.islandDesc}</span>
            </div>
            <span className={`badge-state-tag${activeBadge.unlocked ? " is-unlocked" : ""}`}>
              {activeBadge.unlocked ? "已点亮 ✓" : activeBadge.progressText}
            </span>
          </div>
        )
      )}

      {compact && result.badges.length > 6 && (
        <button
          type="button"
          className="text-button badge-expand-btn"
          onClick={() => setExpanded((cur) => !cur)}
        >
          {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          {expanded ? "收起部分徽章" : `展开全部 ${result.badges.length} 枚成就徽章`}
        </button>
      )}
    </section>
  );
}
