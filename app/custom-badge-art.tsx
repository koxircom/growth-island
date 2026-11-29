"use client";

import { findCustomBadgeTemplate } from "@/lib/custom-badges";
import type { CustomBadgeRank } from "@/lib/model";

export function CustomBadgeRankTag({ rank }: { rank: CustomBadgeRank }) {
  return (
    <span className={`custom-badge-rank is-rank-${rank}`} aria-label={`${rank} 级`}>
      {rank}
    </span>
  );
}

export function CustomBadgeArt({
  badgeKey,
  isMc = false,
  size = 34,
}: {
  badgeKey: string;
  isMc?: boolean;
  size?: number;
}) {
  const tpl = findCustomBadgeTemplate(badgeKey);
  const c = tpl.accent;

  if (isMc) {
    return (
      <span
        className="custom-badge-art is-mc"
        style={{ background: tpl.bg, borderColor: c }}
        aria-hidden="true"
      >
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          shapeRendering="crispEdges"
          aria-hidden="true"
        >
          <rect x="2" y="2" width="12" height="12" fill="#fffdf7" stroke={c} strokeWidth="2" />
          {tpl.key === "warm_guardian" && (
            <>
              <rect x="4" y="5" width="3" height="3" fill={c} />
              <rect x="9" y="5" width="3" height="3" fill={c} />
              <rect x="4" y="7" width="8" height="3" fill={c} />
              <rect x="6" y="10" width="4" height="2" fill={c} />
            </>
          )}
          {tpl.key === "gentle_manners" && (
            <>
              <rect x="5" y="4" width="6" height="5" fill={c} />
              <rect x="4" y="9" width="8" height="3" fill={c} />
              <rect x="6" y="6" width="4" height="2" fill="#fffdf7" />
            </>
          )}
          {tpl.key === "independent_star" && (
            <>
              <rect x="7" y="3" width="2" height="10" fill={c} />
              <rect x="3" y="7" width="10" height="2" fill={c} />
              <rect x="5" y="5" width="6" height="6" fill={c} opacity="0.7" />
            </>
          )}
          {tpl.key === "brave_breakthrough" && (
            <>
              <rect x="4" y="4" width="8" height="6" fill={c} />
              <rect x="6" y="10" width="4" height="2" fill={c} />
              <rect x="6" y="6" width="4" height="2" fill="#fde047" />
            </>
          )}
          {tpl.key === "little_helper" && (
            <>
              <rect x="4" y="6" width="8" height="6" fill={c} />
              <rect x="6" y="4" width="4" height="2" fill={c} />
              <rect x="6" y="8" width="4" height="2" fill="#fffdf7" />
            </>
          )}
          {tpl.key === "focus_scholar" && (
            <>
              <rect x="4" y="4" width="4" height="8" fill={c} />
              <rect x="8" y="4" width="4" height="8" fill={c} opacity="0.8" />
              <rect x="7" y="4" width="2" height="8" fill="#fffdf7" />
            </>
          )}
          {tpl.key === "self_control" && (
            <>
              <rect x="4" y="4" width="8" height="8" fill={c} />
              <rect x="7" y="5" width="2" height="4" fill="#fffdf7" />
              <rect x="7" y="8" width="3" height="2" fill="#fffdf7" />
            </>
          )}
          {tpl.key === "creative_spark" && (
            <>
              <rect x="6" y="3" width="4" height="5" fill="#facc15" />
              <rect x="5" y="5" width="6" height="4" fill={c} />
              <rect x="6" y="10" width="4" height="2" fill="#64748b" />
            </>
          )}
          {tpl.key === "sport_champ" && (
            <>
              <rect x="4" y="4" width="8" height="4" fill={c} />
              <rect x="6" y="8" width="4" height="2" fill={c} />
              <rect x="5" y="10" width="6" height="2" fill={c} />
            </>
          )}
          {tpl.key === "sharing_angel" && (
            <>
              <rect x="3" y="6" width="4" height="5" fill={c} />
              <rect x="9" y="6" width="4" height="5" fill={c} />
              <rect x="6" y="4" width="4" height="4" fill="#f59e0b" />
            </>
          )}
        </svg>
      </span>
    );
  }

  return (
    <span
      className="custom-badge-art"
      style={{ background: tpl.bg, borderColor: `${c}44`, color: c }}
      aria-hidden="true"
    >
      <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <circle cx="16" cy="16" r="14" fill="#ffffff" stroke={c} strokeWidth="2" />
        {tpl.key === "warm_guardian" && (
          <path
            d="M16 24.5C16 24.5 7.5 19.2 7.5 13C7.5 10.3 9.6 8.3 12.1 8.3C13.8 8.3 15.2 9.2 16 10.6C16.8 9.2 18.2 8.3 19.9 8.3C22.4 8.3 24.5 10.3 24.5 13C24.5 19.2 16 24.5 16 24.5Z"
            fill={c}
          />
        )}
        {tpl.key === "gentle_manners" && (
          <>
            <path d="M9 12L12.5 8L16 12L19.5 8L23 12V20H9V12Z" fill={c} />
            <rect x="10" y="21.5" width="12" height="2.5" rx="1.2" fill={c} />
          </>
        )}
        {tpl.key === "independent_star" && (
          <path
            d="M16 6.5L18.8 12.4L25.3 13.3L20.5 17.8L21.7 24.3L16 21.1L10.3 24.3L11.5 17.8L6.7 13.3L13.2 12.4L16 6.5Z"
            fill={c}
          />
        )}
        {tpl.key === "brave_breakthrough" && (
          <>
            <path d="M16 6.5L23.5 9.8V16C23.5 20.6 20.1 24.1 16 25.5C11.9 24.1 8.5 20.6 8.5 16V9.8L16 6.5Z" fill={c} />
            <path d="M12.8 16L15 18.2L19.5 13.5" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </>
        )}
        {tpl.key === "little_helper" && (
          <>
            <rect x="9" y="13" width="14" height="10" rx="3" fill={c} />
            <path d="M12.5 13V10.8C12.5 9.5 13.5 8.5 14.8 8.5H17.2C18.5 8.5 19.5 9.5 19.5 10.8V13" stroke={c} strokeWidth="2.2" />
            <circle cx="16" cy="18" r="2" fill="#ffffff" />
          </>
        )}
        {tpl.key === "focus_scholar" && (
          <>
            <path d="M8.5 9.5C11.2 9.5 14 10.4 16 12C18 10.4 20.8 9.5 23.5 9.5V22C20.8 22 18 22.8 16 24C14 22.8 11.2 22 8.5 22V9.5Z" fill={c} />
            <path d="M16 12V24" stroke="#ffffff" strokeWidth="1.8" />
          </>
        )}
        {tpl.key === "self_control" && (
          <>
            <circle cx="16" cy="16.5" r="7.5" fill={c} />
            <path d="M16 12V16.8L19.2 18.6" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
            <rect x="13.5" y="6.5" width="5" height="2.2" rx="1.1" fill={c} />
          </>
        )}
        {tpl.key === "creative_spark" && (
          <>
            <path d="M16 7C12.7 7 10 9.6 10 12.8C10 15 11.3 16.8 12.7 18.1C13.2 18.6 13.5 19.3 13.5 20H18.5C18.5 19.3 18.8 18.6 19.3 18.1C20.7 16.8 22 15 22 12.8C22 9.6 19.3 7 16 7Z" fill={c} />
            <rect x="13" y="21.5" width="6" height="3" rx="1.5" fill={c} opacity="0.75" />
          </>
        )}
        {tpl.key === "sport_champ" && (
          <>
            <path d="M10.5 8.5H21.5V14C21.5 17 19 19.5 16 19.5C13 19.5 10.5 17 10.5 14V8.5Z" fill={c} />
            <path d="M16 19.5V23.5M12 24H20" stroke={c} strokeWidth="2.4" strokeLinecap="round" />
          </>
        )}
        {tpl.key === "sharing_angel" && (
          <>
            <circle cx="11.5" cy="17.5" r="4.5" fill={c} opacity="0.88" />
            <circle cx="20.5" cy="17.5" r="4.5" fill={c} opacity="0.88" />
            <path d="M16 7.5L17.4 10.5L20.7 11L18.3 13.3L18.9 16.5L16 15L13.1 16.5L13.7 13.3L11.3 11L14.6 10.5L16 7.5Z" fill="#f59e0b" />
          </>
        )}
      </svg>
    </span>
  );
}
