"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Gift, Mountain } from "lucide-react";
import type { Child, Dashboard } from "../lib/model";
import {
  ALTITUDE_MILESTONES,
  balanceDayRedemptions,
  balanceStarDays,
  currentAltitudeInfo,
} from "../lib/balance-trend";
import { ALTITUDE_CLIMB_VOICE } from "../lib/badges";
import { Animal } from "./art";
import { MinecraftChestIcon } from "./minecraft-art";
import { RuleSpeaker } from "./rule-speaker";
import { useTheme } from "./theme-provider";

const WEEK_LABELS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function shortDayTick(day: string, today: string) {
  if (day === today) return "今天";
  const d = new Date(day + "T12:00:00Z");
  return WEEK_LABELS[d.getUTCDay()] || day.slice(5);
}

function chartChildren(data: Dashboard, child: Child) {
  const seen = new Set<string>();
  return [...data.children, child].filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

function sharedBalanceDomain(
  data: Dashboard,
  child: Child,
  today: string,
  days: number,
  targetCeiling: number,
) {
  const values = chartChildren(data, child).flatMap((item) => {
    const result = balanceStarDays(data, item.id, today, days);
    if (result.reason || result.empty) return [];
    return result.points.map((point) => Number(point.balance)).filter(Number.isFinite);
  });
  if (!values.length) return { bottom: 0, top: Math.max(20, targetCeiling || 4), step: 5 };
  const low = Math.min(0, ...values);
  const rawHigh = Math.max(0, ...values);
  const high = targetCeiling > rawHigh && targetCeiling <= rawHigh + 20 ? targetCeiling : rawHigh;
  const step = Math.max(1, Math.ceil((high - low) / 4));
  const bottom = Math.floor(low / step) * step;
  const top = bottom + step * 4;
  return { bottom, top, step };
}

export function BalanceStarsTrend({
  data,
  child,
  today,
  days = 30,
}: {
  data: Dashboard;
  child: Child;
  today: string;
  days?: number;
}) {
  const { theme, copy } = useTheme();
  const isMc = theme === "minecraft";
  const [windowDays, setWindowDays] = useState<number>(Math.max(1, Math.floor(days)));
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [pinnedIndex, setPinnedIndex] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const touchHandled = useRef(false);
  const gradId = useId().replace(/[^a-zA-Z0-9_-]/g, "");

  const result = useMemo(
    () => balanceStarDays(data, child.id, today, windowDays),
    [data, child.id, today, windowDays],
  );
  const redemptionsByDay = useMemo(
    () => balanceDayRedemptions(data, child.id, today, windowDays),
    [data, child.id, today, windowDays],
  );

  const lastPoint = result.points[result.points.length - 1];
  const latestBalance = lastPoint?.balance ?? 0;
  const altitude = currentAltitudeInfo(latestBalance);
  const targetCeiling = altitude.nextMilestone ?? altitude.currentMilestone ?? 20;

  const domain = useMemo(
    () => sharedBalanceDomain(data, child, today, windowDays, targetCeiling),
    [data, child, today, windowDays, targetCeiling],
  );

  const chartTop = 28;
  const chartHeight = 114;
  const chartBaseline = chartTop + chartHeight;
  const chartLeft = 36;
  const chartWidth = 308;
  const pointCount = Math.max(1, result.points.length);
  const slotWidth = chartWidth / pointCount;
  const x = (index: number) =>
    pointCount === 1
      ? chartLeft + chartWidth / 2
      : chartLeft + (index * chartWidth) / (pointCount - 1);
  const span = Math.max(1, domain.top - domain.bottom);
  const y = (value: number) => chartBaseline - ((value - domain.bottom) / span) * chartHeight;
  const firstDay = result.points[0]?.day || today;
  const midPoint = result.points[Math.floor((pointCount - 1) / 2)];
  const unavailable = result.reason || (result.empty ? "缺少可信历史流水，暂不推算余额走势。" : "");
  const lineColor = child.color || "#377b67";

  const activeIndex = hoveredIndex ?? pinnedIndex;
  const activePoint = activeIndex !== null ? result.points[activeIndex] ?? null : null;
  const inspectedPoint = activePoint ?? lastPoint;
  const inspectedRedemptions = inspectedPoint ? redemptionsByDay.get(inspectedPoint.day) || [] : [];

  function indexFromClientX(clientX: number) {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const svgX = ((clientX - rect.left) / rect.width) * 360;
    if (svgX < chartLeft - 6 || svgX > chartLeft + chartWidth + 6) return null;
    if (pointCount <= 1) return 0;
    const ratio = (svgX - chartLeft) / chartWidth;
    return Math.max(0, Math.min(pointCount - 1, Math.round(ratio * (pointCount - 1))));
  }

  function handleTouch(clientX: number) {
    const idx = indexFromClientX(clientX);
    if (idx === null) return;
    touchHandled.current = true;
    setHoveredIndex(null);
    setPinnedIndex(idx);
  }

  const linePoints = result.points.map((point, index) => `${x(index)},${y(point.balance)}`).join(" ");
  const fillBottomY = Math.min(chartBaseline, y(Math.max(0, domain.bottom)));
  const areaPath =
    result.points.length > 0
      ? `M ${x(0)},${y(result.points[0].balance)} ` +
        result.points.slice(1).map((p, idx) => `L ${x(idx + 1)},${y(p.balance)}`).join(" ") +
        ` L ${x(result.points.length - 1)},${fillBottomY} L ${x(0)},${fillBottomY} Z`
      : "";

  const visibleMilestones = ALTITUDE_MILESTONES.filter((m) => m > domain.bottom && m <= domain.top);
  const avatarX = Math.min(332, Math.max(chartLeft, x(pointCount - 1) - 12));
  const avatarY = lastPoint ? Math.max(2, Math.min(chartBaseline - 26, y(lastPoint.balance) - 27)) : 12;

  return (
    <section className="panel trend-panel balance-trend">
      <div className="trend-panel-head">
        <h3>{copy.balanceChartTitle(windowDays)}</h3>
        <div className="chart-window-switch" role="group" aria-label="余额走势时间范围">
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

      <div className="altitude-banner">
        <span className="altitude-banner-copy">
          <Mountain size={15} aria-hidden="true" />
          {altitude.currentMilestone ? (
            <>
              已登上 <strong>{altitude.currentMilestone}★ {copy.altitudeNames[altitude.currentMilestone]}</strong>
              {altitude.nextMilestone
                ? ` · 距 ${altitude.nextMilestone}★ ${copy.altitudeNames[altitude.nextMilestone]} 差 ${altitude.gapToNext} 星`
                : " · 已抵达最高星空顶峰 ✨"}
            </>
          ) : (
            <>
              正在向 <strong>20★ {copy.altitudeNames[20]}</strong> 攀登（还差 {altitude.gapToNext} 星）
            </>
          )}
        </span>
        <RuleSpeaker label="小岛探险海拔" text={ALTITUDE_CLIMB_VOICE} />
      </div>

      <p className="small">按家庭时区的星星流水核对每日结束余额；虚线对应存星利息海拔营地，礼物标记代表开心兑换了奖励。</p>
      {unavailable ? (
        <p role="status" className="notice">{unavailable}</p>
      ) : (
        <>
          <div className="balance-trend-chart" onMouseLeave={() => setHoveredIndex(null)}>
            <svg
              ref={svgRef}
              viewBox="0 0 360 176"
              role="img"
              aria-label={`${child.nickname}星星余额累计与小岛海拔走势，纵轴单位星`}
              onTouchStart={(e) => {
                if (e.touches[0]) handleTouch(e.touches[0].clientX);
              }}
              onTouchMove={(e) => {
                if (e.touches[0]) handleTouch(e.touches[0].clientX);
              }}
            >
              <title>{`${child.nickname}近 ${windowDays} 天星星余额与海拔走势`}</title>
              <defs>
                <linearGradient id={`bal-fill-${gradId}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={lineColor} stopOpacity="0.28" />
                  <stop offset="100%" stopColor={lineColor} stopOpacity="0.02" />
                </linearGradient>
              </defs>

              {[0, 1, 2, 3, 4].map((tick) => {
                const value = domain.bottom + domain.step * tick;
                return (
                  <g key={tick}>
                    <line x1={chartLeft} x2={chartLeft + chartWidth} y1={y(value)} y2={y(value)} stroke="#e7eee8" strokeDasharray="4 5" />
                    <text x={chartLeft - 6} y={y(value) + 4} textAnchor="end" fontSize="10.5" fill="#52665b">
                      {Number(value.toFixed(1))}
                    </text>
                  </g>
                );
              })}

              {/* 20 / 40 / 60 / 80 / 100 Altitude landmark lines */}
              {visibleMilestones.map((m) => {
                const reached = latestBalance >= m;
                const ly = y(m);
                return (
                  <g key={m} className="altitude-line">
                    <line
                      x1={chartLeft}
                      x2={chartLeft + chartWidth}
                      y1={ly}
                      y2={ly}
                      stroke={reached ? "#eab308" : "#94b5a7"}
                      strokeWidth={reached ? "1.2" : "1"}
                      strokeDasharray={isMc ? "3 3" : "5 4"}
                      opacity={reached ? 0.78 : 0.6}
                    />
                    <text
                      x={chartLeft + 4}
                      y={ly - 3}
                      textAnchor="start"
                      fontSize="9"
                      fontWeight={reached ? "700" : "500"}
                      fill={reached ? "#9a6c00" : "#5e786c"}
                    >
                      {m}★ {copy.altitudeNames[m]}
                    </text>
                  </g>
                );
              })}

              {areaPath && <path d={areaPath} fill={`url(#bal-fill-${gradId})`} />}

              {activeIndex !== null && (
                <line
                  x1={x(activeIndex)}
                  x2={x(activeIndex)}
                  y1={chartTop}
                  y2={chartBaseline}
                  stroke={lineColor}
                  strokeWidth="1"
                  strokeDasharray="3 3"
                  opacity="0.55"
                />
              )}

              <polyline
                fill="none"
                stroke={lineColor}
                strokeWidth={isMc ? "3.2" : "2.8"}
                strokeLinejoin={isMc ? "miter" : "round"}
                points={linePoints}
              />

              {result.points.map((point, index) => {
                const px = x(index);
                const py = y(point.balance);
                const hasRedemption = (redemptionsByDay.get(point.day) || []).length > 0;
                const isSelected = activeIndex === index;
                const hitW = Math.max(8, slotWidth);
                const hitX = Math.max(chartLeft - 4, Math.min(chartLeft + chartWidth - hitW + 4, px - hitW / 2));

                return (
                  <g
                    key={point.day}
                    className="earned-bar-group"
                    tabIndex={0}
                    role="button"
                    aria-label={`${point.day}，余额 ${point.balance} 星${hasRedemption ? "，当天兑换过奖励" : ""}`}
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
                    <title>{`${point.day}：余额 ${point.balance} 星`}</title>
                    <rect x={hitX} y={chartTop} width={hitW} height={chartHeight} fill="transparent" />
                    <circle
                      cx={px}
                      cy={py}
                      r={isSelected ? 4.5 : hasRedemption ? 3.5 : 2.3}
                      fill={hasRedemption ? "#f59e0b" : lineColor}
                      stroke={isSelected || hasRedemption ? "#ffffff" : "none"}
                      strokeWidth={1.5}
                    />
                    {hasRedemption && (
                      isMc ? (
                        <svg x={px - 7} y={Math.max(chartTop - 4, py - 18)} width="14" height="14">
                          <MinecraftChestIcon size={14} />
                        </svg>
                      ) : (
                        <g transform={`translate(${px}, ${Math.max(chartTop + 6, py - 12)})`}>
                          <circle cx="0" cy="0" r="6" fill="#fef3c7" stroke="#d97706" strokeWidth="1" />
                          <rect x="-3" y="-1.5" width="6" height="4.5" rx="1" fill="#f59e0b" />
                          <line x1="0" y1="-2.5" x2="0" y2="3" stroke="#fffbeb" strokeWidth="1" />
                        </g>
                      )
                    )}
                  </g>
                );
              })}

              {/* Child's avatar riding at today's altitude point */}
              {lastPoint && (
                <g pointerEvents="none">
                  <svg
                    x={avatarX}
                    y={avatarY}
                    width="24"
                    height="24"
                    style={{ overflow: "visible" }}
                  >
                    <Animal kind={child.avatar} size={24} />
                  </svg>
                </g>
              )}

              {windowDays === 7 ? (
                result.points.map((point, index) => (
                  <text key={point.day} x={x(index)} y="162" textAnchor="middle" fontSize="10" fill="#52665b">
                    {shortDayTick(point.day, today)}
                  </text>
                ))
              ) : (
                <>
                  <text x={chartLeft} y="162" fontSize="10.5" fill="#52665b">{firstDay.slice(5)}</text>
                  {midPoint && (
                    <text x={chartLeft + chartWidth / 2} y="162" textAnchor="middle" fontSize="10" fill="#7c8f83">
                      {midPoint.day.slice(5)}
                    </text>
                  )}
                  <text x={chartLeft + chartWidth} y="162" textAnchor="end" fontSize="10.5" fill="#52665b">
                    {(lastPoint?.day || today).slice(5)}
                  </text>
                </>
              )}
            </svg>
          </div>

          <div className="earned-status-card" role="status">
            <div className="earned-status-head">
              <p>
                <strong>
                  {inspectedPoint?.day || today} · {inspectedPoint?.day === today ? "当前" : "日终"}余额{" "}
                  {inspectedPoint?.balance || 0} 星
                </strong>{" "}
                · 净变动 {(inspectedPoint?.delta || 0) > 0 ? "+" : ""}
                {inspectedPoint?.delta || 0} 星
              </p>
              {pinnedIndex !== null ? (
                <button type="button" className="text-button earned-reset-btn" onClick={() => setPinnedIndex(null)}>
                  回到今天
                </button>
              ) : (
                <span className="earned-hint">滑过或轻触曲线看当天变化</span>
              )}
            </div>
            <p className="small" style={{ marginTop: 4 }}>
              当日流入 +{inspectedPoint?.income || 0} 星 · 流出 -{inspectedPoint?.expense || 0} 星 · {inspectedPoint?.count || 0} 笔
            </p>
            {inspectedRedemptions.length > 0 && (
              <ul className="earned-detail-list">
                {inspectedRedemptions.map((item) => (
                  <li key={item.id}>
                    <Gift size={13} aria-hidden="true" />
                    <span>开心兑换【{item.name}】（星星换成了喜欢的奖励）</span>
                    <strong>-{item.cost} 星</strong>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <details>
            <summary>查看每日余额</summary>
            <p className="small">区间开始前余额：{result.opening} 星；由完整历史流水核对。</p>
            <div className="stats-table-scroll">
              <table>
                <caption>{child.nickname}每日星星余额</caption>
                <thead><tr><th>日期</th><th>余额</th><th>净变动</th></tr></thead>
                <tbody>{result.points.map((point) => <tr key={point.day}><td>{point.day}</td><td>{point.balance}</td><td>{point.delta}</td></tr>)}</tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
