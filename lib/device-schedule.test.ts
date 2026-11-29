import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {
 deviceScheduleReason,
 deviceScheduleWindowRemainingSeconds,
 formatScheduleDays,
 formatScheduleWindows,
 formatDeviceAllowedSchedule,
 formatTvAllowedSchedule,
} from "./device-schedule";
import {walletStartReason,tvStartReason} from "./child-action-reasons";
import {usageCooldownRemaining} from "./time-wallet";
import {safeError,type DeviceUsage} from "./model";

describe("device schedules",()=>{
 const rules={schedule_enabled:true,schedules:[{enabled:true,days:[1],start:"18:00",end:"20:00"}]};
 const at=(s:string)=>Date.parse(s);

 it("allows exact start, rejects exact end in family timezone",()=>{
  expect(deviceScheduleReason(rules,"Asia/Shanghai",at("2026-11-16T10:00:00Z"))).toBe("");
  expect(deviceScheduleReason(rules,"Asia/Shanghai",at("2026-11-16T12:00:00Z"))).not.toBe("");
 });

 it("maps all Mon-Sun ISO weekdays (1..7) accurately in Asia/Shanghai vs UTC",()=>{
  // 2026-11-23 is Monday in Asia/Shanghai; 2026-11-22 16:30Z is 2026-11-23 00:30+08:00 (Monday!)
  const monOnly={schedule_enabled:true,schedules:[{enabled:true,days:[1],start:"00:15",end:"01:00"}]};
  expect(deviceScheduleReason(monOnly,"Asia/Shanghai",at("2026-11-22T16:30:00Z"))).toBe("");
  expect(deviceScheduleReason(monOnly,"UTC",at("2026-11-22T16:30:00Z"))).not.toBe("");

  // Test every single ISO weekday 1..7 at 10:00 Asia/Shanghai (02:00Z) on 2026-11-23..2026-11-29
  const dates=[
   "2026-11-23T02:00:00Z", // 1 Mon
   "2026-11-24T02:00:00Z", // 2 Tue
   "2026-11-25T02:00:00Z", // 3 Wed
   "2026-11-26T02:00:00Z", // 4 Thu
   "2026-11-27T02:00:00Z", // 5 Fri
   "2026-11-28T02:00:00Z", // 6 Sat
   "2026-11-29T02:00:00Z", // 7 Sun
  ];
  for(let iso=1;iso<=7;iso++){
   const dev={schedule_enabled:true,schedules:[{enabled:true,days:[iso],start:"09:00",end:"12:00"}]};
   for(let j=0;j<7;j++){
    const res=deviceScheduleReason(dev,"Asia/Shanghai",at(dates[j]));
    if(j+1===iso){
     expect(res).toBe("");
    }else{
     expect(res).toContain("不在允许使用的时段内");
     expect(res).not.toContain("休息时间");
    }
   }
  }
 });

 it("evaluates live Switch schedule across Friday and Weekend accurately",()=>{
  const liveSwitch={
   schedule_enabled:true,
   schedules:[
    {end:"19:50",days:[6,7],start:"09:00",enabled:true},
    {end:"19:40",days:[5],start:"18:00",enabled:true},
   ],
  };
  // Friday 2026-11-27 18:30+08:00 -> 10:30Z
  expect(deviceScheduleReason(liveSwitch,"Asia/Shanghai",at("2026-11-27T10:30:00Z"))).toBe("");
  expect(deviceScheduleWindowRemainingSeconds(liveSwitch,"Asia/Shanghai",at("2026-11-27T10:30:00Z"))).toBe(4200);
  // Friday 2026-11-27 19:40+08:00 -> 11:40Z (exact end)
  expect(deviceScheduleReason(liveSwitch,"Asia/Shanghai",at("2026-11-27T11:40:00Z"))).toContain("不在允许使用的时段内");
  // Sunday 2026-11-29 14:26+08:00 -> 06:26Z
  expect(deviceScheduleReason(liveSwitch,"Asia/Shanghai",at("2026-11-29T06:26:00Z"))).toBe("");
  expect(deviceScheduleWindowRemainingSeconds(liveSwitch,"Asia/Shanghai",at("2026-11-29T06:26:00Z"))).toBe((5*60+24)*60);
  // Monday 2026-11-23 18:30+08:00 -> 10:30Z
  expect(deviceScheduleReason(liveSwitch,"Asia/Shanghai",at("2026-11-23T10:30:00Z"))).toContain("不在允许使用的时段内");
 });

 it("keeps empty or disabled windows locked",()=>{
  expect(deviceScheduleReason({...rules,schedules:[]},"UTC",Date.now())).not.toBe("");
  expect(deviceScheduleReason({schedule_enabled:false},"UTC",null)).toBe("");
 });

 it("supports overnight windows tied to start weekday",()=>{
  const d={schedule_enabled:true,schedules:[{enabled:true,days:[7],start:"23:00",end:"01:00"}]};
  expect(deviceScheduleReason(d,"Asia/Shanghai",at("2026-11-15T16:30:00Z"))).toBe("");
  expect(deviceScheduleReason(d,"Asia/Shanghai",at("2026-11-15T17:00:00Z"))).not.toBe("");
 });

 it("computes remaining seconds within normal, overnight, and overlapping windows",()=>{
  expect(deviceScheduleWindowRemainingSeconds({schedule_enabled:false,schedules:rules.schedules},"Asia/Shanghai",at("2026-11-16T10:00:00Z"))).toBeNull();
  expect(deviceScheduleWindowRemainingSeconds(rules,"Asia/Shanghai",at("2026-11-16T10:30:00Z"))).toBe(5400);
  expect(deviceScheduleWindowRemainingSeconds(rules,"Asia/Shanghai",at("2026-11-16T12:00:00Z"))).toBeNull();
  const overnight={schedule_enabled:true,schedules:[{enabled:true,days:[7],start:"23:00",end:"01:00"}]};
  expect(deviceScheduleWindowRemainingSeconds(overnight,"Asia/Shanghai",at("2026-11-15T15:30:00Z"))).toBe(5400);
  expect(deviceScheduleWindowRemainingSeconds(overnight,"Asia/Shanghai",at("2026-11-15T16:30:00Z"))).toBe(1800);
  const overlap={schedule_enabled:true,schedules:[
   {enabled:true,days:[1],start:"18:00",end:"19:00"},
   {enabled:true,days:[1],start:"18:30",end:"21:00"},
  ]};
  expect(deviceScheduleWindowRemainingSeconds(overlap,"Asia/Shanghai",at("2026-11-16T10:45:00Z"))).toBe(8100);
 });
});

describe("schedule display formatting (Simplified Chinese)",()=>{
 it("formats weekday combinations cleanly",()=>{
  expect(formatScheduleDays([5])).toBe("周五");
  expect(formatScheduleDays([7,6])).toBe("周六、周日");
  expect(formatScheduleDays([1,2,3,4,5])).toBe("周一至周五");
  expect(formatScheduleDays([1,2,3,4,5,6,7])).toBe("每天");
  expect(formatScheduleDays([1,3,5])).toBe("周一、周三、周五");
  expect(formatScheduleDays([1,2,3,6,7])).toBe("周一至周三、周六、周日");
 });

 it("formats Switch device schedules chronologically and handles unrestricted/empty/inactive states",()=>{
  const liveSwitch={
   active:true,
   schedule_enabled:true,
   schedules:[
    {end:"19:50",days:[6,7],start:"09:00",enabled:true},
    {end:"19:40",days:[5],start:"18:00",enabled:true},
   ],
  };
  const formatted=formatDeviceAllowedSchedule(liveSwitch);
  expect(formatted.state).toBe("active");
  expect(formatted.text).toBe("允许时段：周五 18:00-19:40 · 周六、周日 09:00-19:50");
  expect(formatted.windows).toEqual([
   {daysText:"周五",timeText:"18:00-19:40",text:"周五 18:00-19:40"},
   {daysText:"周六、周日",timeText:"09:00-19:50",text:"周六、周日 09:00-19:50"},
  ]);

  expect(formatDeviceAllowedSchedule({active:true,schedule_enabled:false,schedules:[]}).text).toBe("允许时段：不限时段（全天可用）");
  expect(formatDeviceAllowedSchedule({active:true,schedule_enabled:true,schedules:[{days:[1],start:"18:00",end:"19:00",enabled:false}]}).text).toBe("允许时段：暂未开放（无启用时段）");
  expect(formatDeviceAllowedSchedule({active:false,schedule_enabled:true,schedules:[]}).text).toBe("允许时段：设备已停用");
 });

 it("formats TV settings schedules including manual_block and overnight labels",()=>{
  const tvConfig={
   config:{
    manual_block:false,
    schedules:[
     {days:[6,7],start:"08:00",end:"20:20",enabled:true},
     {days:[1,2,3,4,5],start:"18:00",end:"20:00",enabled:true},
    ],
   },
  };
  expect(formatTvAllowedSchedule(tvConfig).text).toBe("允许时段：周一至周五 18:00-20:00 · 周六、周日 08:00-20:20");
  expect(formatTvAllowedSchedule({config:{manual_block:true,schedules:tvConfig.config.schedules}}).text).toBe("允许时段：周一至周五 18:00-20:00 · 周六、周日 08:00-20:20（家长已暂停观看）");
  expect(formatTvAllowedSchedule({config:{manual_block:false,schedules:[]}}).text).toBe("允许时段：暂未开放（无启用时段）");
  expect(formatTvAllowedSchedule(null).text).toBe("允许时段：正在读取电视约定");
  expect(formatScheduleWindows([{days:[7],start:"23:00",end:"01:00",enabled:true}])[0]?.text).toBe("周日 23:00-次日01:00");
 });
});

describe("cross-device isolation & cooldown vs outside-schedule differentiation",()=>{
 it("keeps TV rest/cooldown and Switch schedule strictly isolated",()=>{
  const tvId="tv-dev",switchId="sw-dev",tabletId="tab-dev";
  const now=Date.parse("2026-11-29T06:26:00Z"); // Sunday 14:26 Asia/Shanghai
  const usages=[
   {id:"u1",child_id:"child-a",device_id:tvId,device_name:"电视",status:"stopped",ended_at:"2026-11-29T06:20:00Z",cooldown_seconds:900,reserved_seconds:600,started_at:"2026-11-29T06:10:00Z",deadline_at:"2026-11-29T06:20:00Z",actual_seconds:600},
   {id:"u2",child_id:"child-a",device_id:tabletId,device_name:"平板",status:"stopped",ended_at:"2026-11-29T06:22:00Z",cooldown_seconds:900,reserved_seconds:600,started_at:"2026-11-29T06:12:00Z",deadline_at:"2026-11-29T06:22:00Z",actual_seconds:600},
  ] as DeviceUsage[];

  // TV/tablet cooldown never leaks onto Switch or each other.
  expect(usageCooldownRemaining(usages,"child-a",tvId,now)).toBe(540);
  expect(usageCooldownRemaining(usages,"child-a",tabletId,now)).toBe(660);
  expect(usageCooldownRemaining(usages,"child-a",switchId,now)).toBe(0);

  // Switch schedule open on Sunday does not unlock TV when TV is in cooldown or outside TV window.
  const switchDevice={schedule_enabled:true,schedules:[{days:[6,7],start:"09:00",end:"19:50",enabled:true}]};
  expect(deviceScheduleReason(switchDevice,"Asia/Shanghai",now)).toBe("");
  expect(tvStartReason({available:600,fresh:true,manualBlock:false,cooldown:true,windowOpen:true,seconds:600,exactSeconds:true})).toContain("休息时间");
  expect(tvStartReason({available:600,fresh:true,manualBlock:false,cooldown:false,windowOpen:false,seconds:600,exactSeconds:true})).toContain("观看时间");
 });

 it("distinguishes cooldown rest reason from outside-allowed-time reason",()=>{
  expect(safeError(new Error("device_time_cooldown"))).toContain("休息时间");
  expect(safeError(new Error("device_outside_allowed_time"))).toContain("允许使用时段");
  expect(safeError(new Error("device_outside_allowed_time"))).not.toContain("休息时间");
  expect(walletStartReason({active:true,available:600,hasLive:false,cooldown:120,selected:600})).toContain("休息时间");
  expect(walletStartReason({active:true,available:600,hasLive:false,cooldown:0,selected:600})).toBe("");
 });

 it("renders AllowedScheduleSummary in SwitchWallet, TvWallet, TimeWallet, and RewardShelf",()=>{
  for(const file of ["app/switch-wallet.tsx","app/tv-wallet.tsx","app/wallet.tsx","app/reward-shelf.tsx"]){
   expect(readFileSync(file,"utf8")).toContain("AllowedScheduleSummary");
  }
 });

 it("guards Switch cooldown against rejected/expired/cancelled_unsent starts in db/063 and exposes schedule RPC errors in API route",()=>{
  const mig063=readFileSync("db/063_switch_cooldown_guard.sql","utf8");
  expect(mig063).toContain("granted_seconds>0");
  expect(mig063).toContain("NOT IN ('rejected','expired','cancelled_unsent')");
  expect(mig063).toContain("NOT IN ('rejected', 'expired', 'cancelled_unsent')");

  const rpcRoute=readFileSync("app/api/rpc/[name]/route.ts","utf8");
  for(const code of [
   "device_outside_allowed_time",
   "device_time_exceeds_window",
   "device_time_cooldown",
   "switch_selection_required",
   "switch_native_unverified",
   "switch_schedule_unsupported",
   "invalid_device_schedule",
  ]){
   expect(rpcRoute).toContain(`"${code}"`);
  }
 });
});
