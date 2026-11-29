"use client";

import {useId, useMemo, useRef, useState} from "react";
import {Sparkles} from "lucide-react";
import {type Child, type Dashboard, formatTimezoneLabel} from "../lib/model";
import {
  effectiveEarnedStarBreakdown,
  personalBestInWindow,
  SAVINGS_BAR_COLOR,
  STREAK_BAR_COLOR,
  weeklySelfComparison,
  type EarnedStarCategory,
  type EarnedStarDayBreakdown,
} from "../lib/earned-stars";
import {useTheme} from "./theme-provider";

const WEEK_LABELS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function shortDayTick(day: string, today: string) {
  if (day === today) return "今天";
  const d = new Date(day + "T12:00:00Z");
  return WEEK_LABELS[d.getUTCDay()] || day.slice(5);
}

type SegmentSlice = {
  category: EarnedStarCategory;
  color: string;
  height: number;
};

function chartChildren(data: Dashboard, child: Child) {
  const seen = new Set<string>();
  return [...data.children, child].filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

function sharedEarnedDomain(data: Dashboard, child: Child, today: string, days: number) {
  const maximum = Math.max(
    0,
    ...chartChildren(data, child).flatMap((item) =>
      effectiveEarnedStarBreakdown(data, item.id, today, days).map((point) => Number(point.amount) || 0),
    ),
  );
  const top = Math.max(4, Math.ceil(maximum / 4) * 4);
  return {bottom: 0, top, step: top / 4};
}

function dayLabel(point: EarnedStarDayBreakdown | undefined, fallback: string) {
  return point?.day || fallback;
}

function segmentColor(category: EarnedStarCategory, regularColor: string) {
  if (category === "savings") return SAVINGS_BAR_COLOR;
  if (category === "streak") return STREAK_BAR_COLOR;
  return regularColor;
}

/** Stack bottom->top (regular -> streak -> savings) while keeping bonus caps clearly visible. */
function computeBarSegments(
  point: EarnedStarDayBreakdown,
  totalH: number,
  regularColor: string,
): SegmentSlice[] {
  const rawEntries: {category: EarnedStarCategory; amount: number; minHeight: number}[] = [];
  if (point.regularAmount > 0) rawEntries.push({category: "regular", amount: point.regularAmount, minHeight: 1});
  if (point.streakAmount > 0) rawEntries.push({category: "streak", amount: point.streakAmount, minHeight: 3.5});
  if (point.savingsAmount > 0) rawEntries.push({category: "savings", amount: point.savingsAmount, minHeight: 3.5});
  if (!rawEntries.length || point.amount <= 0) return [];

  const minCap = totalH / rawEntries.length;
  let remainingH = totalH;
  const preliminary = rawEntries.map((entry) => {
    const proportional = (entry.amount / point.amount) * totalH;
    const minH = Math.min(entry.minHeight, minCap);
    return {
      category: entry.category,
      proportional,
      clampedToMin: proportional < minH,
      height: proportional < minH ? minH : proportional,
    };
  });

  const fixedSum = preliminary.filter((s) => s.clampedToMin).reduce((sum, s) => sum + s.height, 0);
  const flexSum = preliminary.filter((s) => !s.clampedToMin).reduce((sum, s) => sum + s.proportional, 0);
  remainingH = Math.max(0, totalH - fixedSum);

  return preliminary.map((s) => ({
    category: s.category,
    color: segmentColor(s.category, regularColor),
    height: s.clampedToMin ? s.height : flexSum > 0 ? (s.proportional / flexSum) * remainingH : 0,
  }));
}

function pointSummaryText(point: EarnedStarDayBreakdown) {
  if (point.amount <= 0) return `${point.day}：无加星记录`;
  const parts: string[] = [];
  if (point.regularAmount > 0) parts.push(`日常/鼓励 +${point.regularAmount}`);
  if (point.streakAmount > 0) parts.push(`连续奖励 +${point.streakAmount}`);
  if (point.savingsAmount > 0) parts.push(`存星利息 +${point.savingsAmount}`);
  const detail = point.items
    .map((item) => `${item.label}${item.count > 1 ? `×${item.count}` : ""} +${item.amount}`)
    .join("、");
  return `${point.day}：获得 ${point.amount} 星（${parts.join("，")}）${detail ? `｜${detail}` : ""}`;
}

export function EarnedStarsTrend({data, child, today, days = 30}: {data: Dashboard; child: Child; today: string; days?: number}) {
  const {theme, copy} = useTheme();
  const isMc = theme === "minecraft";
  const [windowDays, setWindowDays] = useState<number>(Math.max(1, Math.floor(days)));
  const regularColor = child.color || "#377b67";
  const points = useMemo(
    () => effectiveEarnedStarBreakdown(data, child.id, today, windowDays),
    [data, child.id, today, windowDays],
  );
  const domain = useMemo(
    () => sharedEarnedDomain(data, child, today, windowDays),
    [data, child, today, windowDays],
  );
  const selfCompare = useMemo(
    () => weeklySelfComparison(data, child.id, today),
    [data, child.id, today],
  );
  const bestDay = useMemo(() => personalBestInWindow(points), [points]);

  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [pinnedIndex, setPinnedIndex] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const touchHandled = useRef(false);
  const clipPrefix = useId().replace(/[^a-zA-Z0-9_-]/g, "");

  const chartTop = 36;
  const chartHeight = 104;
  const chartBaseline = chartTop + chartHeight;
  const chartLeft = 38;
  const chartWidth = 306;
  const pointCount = Math.max(1, points.length);
  const slotWidth = chartWidth / pointCount;
  const x = (index: number) => chartLeft + (index + 0.5) * slotWidth;
  const y = (value: number) => chartBaseline - ((Math.max(0, value) - domain.bottom) / (domain.top - domain.bottom)) * chartHeight;
  const barWidth = Math.max(1, Math.min(28, slotWidth - (windowDays === 7 ? 10 : 2)));

  const latest = points[points.length - 1];
  const firstDay = dayLabel(points[0], today);
  const midDay = dayLabel(points[Math.floor((pointCount - 1) / 2)], today);
  const lastDay = dayLabel(latest, today);
  const activeIndex = hoveredIndex ?? pinnedIndex;
  const activePoint = activeIndex !== null ? points[activeIndex] ?? null : null;
  const inspectedPoint = activePoint ?? latest;

  function indexFromClientX(clientX: number) {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const svgX = ((clientX - rect.left) / rect.width) * 360;
    if (svgX < chartLeft - 6 || svgX > chartLeft + chartWidth + 6) return null;
    const raw = Math.floor(((svgX - chartLeft) / chartWidth) * pointCount);
    return Math.max(0, Math.min(pointCount - 1, raw));
  }

  function handleTouch(clientX: number) {
    const idx = indexFromClientX(clientX);
    if (idx === null) return;
    touchHandled.current = true;
    setHoveredIndex(null);
    setPinnedIndex(idx);
  }

  return (
    <section className="panel trend-panel earned-trend">
      <div className="trend-panel-head">
        <h3>{copy.earnedChartTitle(windowDays)}</h3>
        <div className="chart-window-switch" role="group" aria-label="每日获星时间范围">
          {[7, 14, 30].map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={windowDays === d}
              onClick={() => {
                setWindowDays(d);
                setHoveredIndex(null);
                setPinnedIndex(null);
              }}
            >
              {d}天
            </button>
          ))}
        </div>
      </div>

      <div className="earned-self-badge" role="status">
        <Sparkles size={13} aria-hidden="true" />
        <span>{selfCompare.summary}</span>
      </div>

      <p className="small">按家庭时区 {formatTimezoneLabel(data.family.timezone)} 统计实际到账且未撤销的收获；连续奖励按达成日、存星利息按结算周一展示。</p>
      <div className="earned-legend" aria-label="柱状图颜色说明">
        <span><i className="earned-swatch" style={{background: regularColor}} />日常 / 鼓励</span>
        <span><i className="earned-swatch" style={{background: STREAK_BAR_COLOR}} />连续奖励</span>
        <span><i className="earned-swatch" style={{background: SAVINGS_BAR_COLOR}} />存星利息</span>
      </div>
      <div
        className="earned-trend-chart"
        onMouseLeave={() => setHoveredIndex(null)}
      >
        <svg
          ref={svgRef}
          viewBox="0 0 360 176"
          role="img"
          aria-label={`${child.nickname}每日获得星星柱图，纵轴单位星`}
          onTouchStart={(e) => {
            if (e.touches[0]) handleTouch(e.touches[0].clientX);
          }}
          onTouchMove={(e) => {
            if (e.touches[0]) handleTouch(e.touches[0].clientX);
          }}
        >
          <title>{`${child.nickname}近 ${windowDays} 天每日获得星星`}</title>
          <defs>
            {points.map((point, index) => {
              const value = Math.max(0, Number(point.amount) || 0);
              if (value <= 0) return null;
              const top = y(value);
              const totalH = Math.max(2, chartBaseline - top);
              const barY = chartBaseline - totalH;
              return (
                <clipPath key={point.day} id={`${clipPrefix}-bar-${index}`}>
                  <rect x={x(index) - barWidth / 2} y={barY} width={barWidth} height={totalH} rx={isMc ? "0" : "2"} />
                </clipPath>
              );
            })}
          </defs>
          {[0, 1, 2, 3, 4].map((tick) => {
            const value = domain.step * tick;
            return (
              <g key={tick}>
                <line x1={chartLeft} x2={chartLeft + chartWidth} y1={y(value)} y2={y(value)} stroke="#e4ebe5" strokeDasharray="4 5" />
                <text x={chartLeft - 6} y={y(value) + 4} textAnchor="end" fontSize="11" fill="#52665b">{value}</text>
              </g>
            );
          })}
          {points.map((point, index) => {
            const value = Math.max(0, Number(point.amount) || 0);
            const isSelected = activeIndex === index;
            const colX = chartLeft + index * slotWidth;
            const barX = x(index) - barWidth / 2;
            const cx = x(index);
            const totalH = value > 0 ? Math.max(2, chartBaseline - y(value)) : 0;
            const barTopY = chartBaseline - totalH;
            const segments = value > 0 ? computeBarSegments(point, totalH, regularColor) : [];
            const isBest = bestDay?.day === point.day;
            const hasBonusBadge = point.savingsAmount > 0 || point.streakAmount > 0;
            const badgeY = Math.max(11, barTopY - 7);
            const crownY = Math.max(8, hasBonusBadge ? badgeY - 8 : barTopY - 7);
            let cursorY = chartBaseline;

            return (
              <g
                key={point.day}
                className="earned-bar-group"
                tabIndex={0}
                role="button"
                aria-label={pointSummaryText(point)}
                aria-pressed={pinnedIndex === index}
                onMouseEnter={() => setHoveredIndex(index)}
                onFocus={() => setHoveredIndex(index)}
                onBlur={() => setHoveredIndex(null)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setPinnedIndex((cur) => (cur === index ? null : index));
                  }
                }}
                onClick={() => {
                  if (touchHandled.current) {
                    touchHandled.current = false;
                    return;
                  }
                  setPinnedIndex((cur) => (cur === index ? null : index));
                }}
              >
                <title>{pointSummaryText(point)}</title>
                <rect
                  className="earned-bar-hit"
                  x={colX}
                  y={chartTop}
                  width={slotWidth}
                  height={chartHeight}
                  rx="2.5"
                  fill={isSelected ? "rgba(55, 123, 103, 0.11)" : "transparent"}
                />
                {value > 0 && (
                  <g clipPath={`url(#${clipPrefix}-bar-${index})`}>
                    {segments.map((seg, segIdx) => {
                      cursorY -= seg.height;
                      const segTop = cursorY;
                      const hasNextAbove = segIdx < segments.length - 1;
                      return (
                        <g key={seg.category}>
                          <rect x={barX} y={segTop} width={barWidth} height={seg.height + 0.3} fill={seg.color} />
                          {isMc && (
                            <rect x={barX} y={segTop} width={barWidth} height="1.5" fill="#ffffff" opacity="0.35" />
                          )}
                          {hasNextAbove && (
                            <line
                              x1={barX}
                              x2={barX + barWidth}
                              y1={segTop}
                              y2={segTop}
                              stroke="#ffffff"
                              strokeWidth="0.9"
                            />
                          )}
                        </g>
                      );
                    })}
                  </g>
                )}

                {/* Bar-top achievement micro-icons */}
                {point.savingsAmount > 0 && (
                  <path
                    d="M0,-4.2 L1.2,-1.2 L4.2,0 L1.2,1.2 L0,4.2 L-1.2,1.2 L-4.2,0 L-1.2,-1.2 Z"
                    transform={`translate(${cx}, ${badgeY})`}
                    fill="#d49b00"
                    stroke="#fffbeb"
                    strokeWidth="0.7"
                  />
                )}
                {point.savingsAmount === 0 && point.streakAmount > 0 && (
                  <path
                    d="M0,-4 C2,-1.8 3.2,0 2.5,2.2 C2,3.4 0.8,4 0,4 C-1,4 -2.2,3.3 -2.6,2 C-3,0.4 -1.6,-1.6 0,-4 Z"
                    transform={`translate(${cx}, ${badgeY})`}
                    fill={STREAK_BAR_COLOR}
                    stroke="#ffffff"
                    strokeWidth="0.7"
                  />
                )}
                {isBest && (
                  <path
                    d="M-4.2,1.5 L-4.2,-2.2 L-1.6,-0.2 L0,-3.2 L1.6,-0.2 L4.2,-2.2 L4.2,1.5 Z"
                    transform={`translate(${cx}, ${crownY})`}
                    fill="#f59e0b"
                    stroke="#78350f"
                    strokeWidth="0.6"
                  />
                )}
              </g>
            );
          })}

          {windowDays === 7 ? (
            points.map((point, index) => (
              <text key={point.day} x={x(index)} y="160" textAnchor="middle" fontSize="10" fill="#52665b">
                {shortDayTick(point.day, today)}
              </text>
            ))
          ) : (
            <>
              <text x={chartLeft} y="160" fontSize="10.5" fill="#52665b">{firstDay.slice(5)}</text>
              <text x={chartLeft + chartWidth / 2} y="160" textAnchor="middle" fontSize="10" fill="#7c8f83">{midDay.slice(5)}</text>
              <text x={chartLeft + chartWidth} y="160" textAnchor="end" fontSize="10.5" fill="#52665b">{lastDay.slice(5)}</text>
            </>
          )}
        </svg>
      </div>

      <div className="earned-status-card" role="status">
        <div className="earned-status-head">
          <p>
            <strong>{inspectedPoint?.day || today} · 获得 {inspectedPoint?.amount || 0} 星</strong> · {inspectedPoint?.count || 0} 笔有效奖励
          </p>
          {pinnedIndex !== null ? (
            <button type="button" className="text-button earned-reset-btn" onClick={() => setPinnedIndex(null)}>
              回到今天
            </button>
          ) : (
            <span className="earned-hint">悬停或轻触柱子看明细</span>
          )}
        </div>
        {inspectedPoint && inspectedPoint.amount > 0 && (
          <>
            <div className="earned-detail-chips">
              {inspectedPoint.regularAmount > 0 && (
                <span><i className="earned-swatch" style={{background: regularColor}} />日常/鼓励 +{inspectedPoint.regularAmount} 星</span>
              )}
              {inspectedPoint.streakAmount > 0 && (
                <span><i className="earned-swatch" style={{background: STREAK_BAR_COLOR}} />连续奖励 +{inspectedPoint.streakAmount} 星</span>
              )}
              {inspectedPoint.savingsAmount > 0 && (
                <span><i className="earned-swatch" style={{background: SAVINGS_BAR_COLOR}} />存星利息 +{inspectedPoint.savingsAmount} 星</span>
              )}
            </div>
            <ul className="earned-detail-list">
              {inspectedPoint.items.map((item) => (
                <li key={`${item.sourceType}-${item.label}`}>
                  <i className="earned-swatch" style={{background: segmentColor(item.category, regularColor)}} />
                  <span>{item.label}{item.count > 1 ? ` ×${item.count}` : ""}</span>
                  <strong>+{item.amount} 星</strong>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      {!points.some((point) => point.amount > 0) && <p className="history-empty">这段时间没有获得星星的入账记录。</p>}
      <details>
        <summary>查看每日数据</summary>
        <div className="stats-table-scroll">
          <table>
            <caption>{child.nickname}每日获得星星</caption>
            <thead><tr><th>日期</th><th>合计</th><th>日常/鼓励</th><th>连续奖励</th><th>存星利息</th><th>笔数</th></tr></thead>
            <tbody>
              {points.map((point) => (
                <tr key={point.day}>
                  <td>{point.day}</td>
                  <td>{point.amount}</td>
                  <td>{point.regularAmount}</td>
                  <td>{point.streakAmount}</td>
                  <td>{point.savingsAmount}</td>
                  <td>{point.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
