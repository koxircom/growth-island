import {describe,it,expect} from 'vitest';
import {ALTITUDE_MILESTONES, balanceDayRedemptions, balanceStarDays, currentAltitudeInfo} from './balance-trend';import type {Dashboard} from './model';
const rows=[['a',20,'2026-10-01T00:00:00Z','manual_bonus'],['a',4,'2026-11-17T15:59:00Z','checkin'],['a',-5,'2026-11-17T16:00:00Z','redemption'],['a',2,'2026-11-18T01:00:00Z','refund'],['a',-1,'2026-11-18T02:00:00Z','star_deduction'],['b',33,'2026-11-18T02:00:00Z','checkin']].map(([child_id,amount,created_at,source_type],i)=>({id:String(i),child_id,amount,created_at,source_type}));
const f={family:{timezone:'Asia/Shanghai'},star_balances:{a:20,b:33},star_ledger:rows} as unknown as Dashboard;
describe('independent daily closing balances',()=>{
 it('carries full opening baseline; includes spends refunds deductions; isolates child',()=>{const a=balanceStarDays(f,'a','2026-11-18',2);expect(a.reason).toBe('');expect(a.opening).toBe(20);expect(a.points.map(p=>p.balance)).toEqual([24,20]);expect(a.points[1]).toMatchObject({delta:-4,income:2,expense:6,count:3});expect(balanceStarDays(f,'b','2026-11-18',2).points.map(p=>p.balance)).toEqual([0,33])});
 it('honors family timezone boundary',()=>{const u={...f,family:{...f.family,timezone:'UTC'}};expect(balanceStarDays(u,'a','2026-11-18',2).points.map(p=>p.balance)).toEqual([19,20])});
 it('does not invent balances from partial or invalid ledger',()=>{expect(balanceStarDays({...f,star_ledger:f.star_ledger!.slice(1)},'a','2026-11-18').points).toEqual([]);expect(balanceStarDays({...f,star_ledger:[...f.star_ledger!,f.star_ledger![0]]},'a','2026-11-18').reason).not.toBe('')});
 it('handles no records, historical baseline and negative historical balance',()=>{const e={...f,star_ledger:[],star_balances:{a:0}} as unknown as Dashboard;expect(balanceStarDays(e,'a','2026-11-18').points.every(p=>p.balance===0)).toBe(true);expect(balanceStarDays(e,'a','2026-11-18').empty).toBe(true);const n={...f,star_ledger:[{id:'n',child_id:'a',amount:-2,created_at:'2026-11-18T02:00:00Z'}],star_balances:{a:-2}} as unknown as Dashboard;expect(balanceStarDays(n,'a','2026-11-18').points.at(-1)?.balance).toBe(-2)});
 it('rejects future and invalid records instead of guessing',()=>{for(const patch of [{created_at:'2026-11-19T00:00:00Z'},{created_at:'not-a-date'},{amount:Number.MAX_SAFE_INTEGER+1}]){const v={...f,star_ledger:f.star_ledger!.map((r,i)=>i===0?{...r,...patch}:r)} as Dashboard;expect(balanceStarDays(v,'a','2026-11-18').reason).not.toBe('')}});
 it('handles one-day windows and zero balances with real history',()=>{expect(balanceStarDays(f,'a','2026-11-18',1).points).toHaveLength(1);expect(balanceStarDays(f,'a','2026-11-18',1).opening).toBe(24);const z={...f,star_ledger:[{id:'z1',child_id:'a',amount:5,created_at:'2026-11-17T00:00:00Z'},{id:'z2',child_id:'a',amount:-5,created_at:'2026-11-18T00:00:00Z'}],star_balances:{a:0}} as unknown as Dashboard;const result=balanceStarDays(z,'a','2026-11-18',2);expect(result.empty).toBe(false);expect(result.points.map(p=>p.balance)).toEqual([5,0])});


 it('tracks altitude milestones and redemption markers by family day',()=>{
  expect(ALTITUDE_MILESTONES).toEqual([20,40,60,80,100]);
  expect(currentAltitudeInfo(45)).toEqual({currentMilestone:40,nextMilestone:60,gapToNext:15});
  expect(currentAltitudeInfo(105)).toEqual({currentMilestone:100,nextMilestone:null,gapToNext:0});
  const markers=balanceDayRedemptions({
   ...f,
   rewards:[{id:'r1',name:'Switch 游戏',kind:'device_time'}],
   redemptions:[{id:'red-1',child_id:'a',reward_id:'r1',reward_name:'Switch 游戏',kind:'device_time',status:'approved'}],
   star_ledger:[{id:'rl1',child_id:'a',amount:-5,source_type:'redemption',source_id:'red-1',created_at:'2026-11-18T02:00:00Z'}],
  } as unknown as Dashboard,'a','2026-11-18',7);
  expect(markers.get('2026-11-18')).toEqual([{id:'rl1',name:'Switch 游戏',cost:5,kind:'device_time'}]);
 });
});
