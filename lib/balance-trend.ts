import { ledgerVisibleForChild } from './earned-stars';
import { type Dashboard, localDay, offsetDay, balance, redemptionName } from './model';

export const ALTITUDE_MILESTONES = [20, 40, 60, 80, 100] as const;
export type AltitudeMilestone = (typeof ALTITUDE_MILESTONES)[number];

export type BalanceDayRedemption = {
  id: string;
  name: string;
  cost: number;
  kind: string;
};

/** get_dashboard returns the complete family ledger (027), not a paginated slice. Fail closed if its sum does not reconcile. */
export function balanceStarDays(data:Dashboard,childId:string,today:string,days=30){
 const points=Array.from({length:days},(_,i)=>({day:offsetDay(today,i-days+1),balance:0,delta:0,income:0,expense:0,count:0}));
 const rows=(data.star_ledger||[]).filter(r=>r.child_id===childId), current=balance(data,childId);
 const fail=(reason:string)=>({points:[],reason,opening:0,empty:rows.length===0});
 if(!Number.isSafeInteger(current)||rows.some(r=>!Number.isSafeInteger(Number(r.amount))||!Number.isFinite(new Date(r.created_at).getTime())))return fail('流水格式暂时无法核对，余额走势暂不展示。');
 if(new Set(rows.map(r=>r.id)).size!==rows.length||rows.reduce((n,r)=>n+Number(r.amount),0)!==current)return fail('流水与当前余额尚未核对一致，暂不推算历史余额。');
 const byDay=new Map(points.map(p=>[p.day,p]));let opening=0;
 for(const r of rows){const day=localDay(data.family.timezone,new Date(r.created_at)),amount=Number(r.amount);if(day>today)return fail('存在晚于当前日期的流水，暂不推算余额走势。');if(day<points[0].day)opening+=amount;const p=byDay.get(day);if(p){p.delta+=amount;p.count++;if(amount>0)p.income+=amount;else p.expense-=amount;}}
 let running=opening;for(const p of points){running+=p.delta;p.balance=running;}
 return{points,reason:'',opening,empty:rows.length===0};
}

/** Collect net (non-refunded) reward redemptions per day inside [today - days + 1, today] for chart gift markers. */
export function balanceDayRedemptions(
  data: Dashboard,
  childId: string,
  today: string,
  days = 30,
): Map<string, BalanceDayRedemption[]> {
  const out = new Map<string, BalanceDayRedemption[]>();
  if (!ledgerVisibleForChild(data.ledger_read_scope, childId)) return out;
  const startDay = offsetDay(today, -(Math.max(1, Math.floor(days)) - 1));
  const rows = (data.star_ledger || []).filter((r) => r.child_id === childId);
  const refundedBySource = new Map<string, number>();
  for (const r of rows) {
    if (r.source_type === 'refund' && Number(r.amount) > 0 && r.source_id) {
      refundedBySource.set(r.source_id, (refundedBySource.get(r.source_id) || 0) + Number(r.amount));
    }
  }
  const byRedemptionId = new Map((data.redemptions || []).filter((r) => r.child_id === childId).map((r) => [r.id, r]));
  for (const r of rows) {
    if (r.source_type !== 'redemption' || Number(r.amount) >= 0) continue;
    const netCost = Math.abs(Number(r.amount)) - (refundedBySource.get(r.source_id) || 0);
    if (netCost <= 0) continue;
    const ts = new Date(r.created_at);
    if (!Number.isFinite(ts.getTime())) continue;
    const day = localDay(data.family.timezone, ts);
    if (day < startDay || day > today) continue;
    const redemption = byRedemptionId.get(r.source_id);
    const name = redemption ? redemptionName(redemption, data.rewards || []) : '兑换奖励';
    const list = out.get(day) || [];
    list.push({
      id: r.id,
      name,
      cost: netCost,
      kind: redemption?.kind || 'activity',
    });
    out.set(day, list);
  }
  return out;
}

export function currentAltitudeInfo(balanceStars: number): {
  currentMilestone: AltitudeMilestone | null;
  nextMilestone: AltitudeMilestone | null;
  gapToNext: number;
} {
  const safe = Number.isFinite(balanceStars) ? Math.max(0, balanceStars) : 0;
  let currentMilestone: AltitudeMilestone | null = null;
  let nextMilestone: AltitudeMilestone | null = null;
  for (const m of ALTITUDE_MILESTONES) {
    if (safe >= m) currentMilestone = m;
    else if (nextMilestone === null) nextMilestone = m;
  }
  return {
    currentMilestone,
    nextMilestone,
    gapToNext: nextMilestone !== null ? Math.max(0, nextMilestone - Math.floor(safe)) : 0,
  };
}
