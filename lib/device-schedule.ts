import type {FamilyDevice} from "./model";

export type ScheduleRuleLike={days:number[];start:string;end:string;enabled:boolean};
export type ScheduleWindowSegment={daysText:string;timeText:string;text:string};
export type FormattedScheduleSummary={
 state:"unrestricted"|"active"|"empty"|"paused"|"loading";
 label:string;
 windows:ScheduleWindowSegment[];
 text:string;
 suffix?:string;
};

const DAY_NAMES=["","一","二","三","四","五","六","日"];
const HHMM=/^([01][0-9]|2[0-3]):[0-5][0-9]$/;

function zonedDateTimeParts(timezone:string,now:number) {
 const parts=new Intl.DateTimeFormat("en-CA",{
  timeZone:timezone,
  year:"numeric",
  month:"2-digit",
  day:"2-digit",
  hour:"2-digit",
  minute:"2-digit",
  second:"2-digit",
  hourCycle:"h23",
 }).formatToParts(now);
 const num=(type:string)=>Number(parts.find(p=>p.type===type)?.value||0);
 const year=num("year"),month=num("month"),dayOfMonth=num("day");
 const hour=num("hour")%24,minute=num("minute"),second=num("second");
 // Compute ISO weekday (1=Mon..7=Sun) from the zoned calendar date so locale weekday strings never matter.
 const day=new Date(Date.UTC(year,month-1,dayOfMonth)).getUTCDay()||7;
 return {day,hour,minute,second};
}

function validDays(days:unknown):number[] {
 if(!Array.isArray(days))return [];
 const unique=new Set<number>();
 for(const d of days){
  if(typeof d==="number"&&Number.isInteger(d)&&d>=1&&d<=7)unique.add(d);
 }
 return [...unique].sort((a,b)=>a-b);
}

/** Format sorted ISO weekdays (1..7) into concise Simplified Chinese day labels. */
export function formatScheduleDays(days:number[]):string {
 const sorted=validDays(days);
 if(!sorted.length)return "";
 if(sorted.length===7)return "每天";
 const runs:[number,number][]=[];
 for(const d of sorted){
  const last=runs.at(-1);
  if(last&&d===last[1]+1)last[1]=d;
  else runs.push([d,d]);
 }
 const parts:string[]=[];
 for(const [start,end] of runs){
  if(end-start+1>=3){
   parts.push(`周${DAY_NAMES[start]}至周${DAY_NAMES[end]}`);
  }else{
   for(let d=start;d<=end;d++)parts.push(`周${DAY_NAMES[d]}`);
  }
 }
 return parts.join("、");
}

/** Format enabled schedule entries in chronological weekday/start order for child UI display. */
export function formatScheduleWindows(schedules:ScheduleRuleLike[]|null|undefined):ScheduleWindowSegment[] {
 if(!Array.isArray(schedules))return [];
 type Entry={earliestDay:number;start:string;end:string;segment:ScheduleWindowSegment};
 const entries:Entry[]=[];
 const seen=new Set<string>();
 for(const s of schedules){
  if(!s||!s.enabled||typeof s.start!=="string"||typeof s.end!=="string")continue;
  if(!HHMM.test(s.start)||!HHMM.test(s.end)||s.start===s.end)continue;
  const days=validDays(s.days);
  if(!days.length)continue;
  const daysText=formatScheduleDays(days);
  const timeText=s.end<s.start?`${s.start}-次日${s.end}`:`${s.start}-${s.end}`;
  const text=`${daysText} ${timeText}`;
  if(seen.has(text))continue;
  seen.add(text);
  entries.push({earliestDay:days[0],start:s.start,end:s.end,segment:{daysText,timeText,text}});
 }
 entries.sort((a,b)=>a.earliestDay-b.earliestDay||a.start.localeCompare(b.start)||a.end.localeCompare(b.end));
 return entries.map(e=>e.segment);
}

export function formatDeviceAllowedSchedule(
 device:Pick<FamilyDevice,"active"|"schedule_enabled"|"schedules">|null|undefined,
):FormattedScheduleSummary {
 const label="允许时段：";
 if(!device)return {state:"loading",label,windows:[],text:`${label}暂未配置`};
 if(device.active===false)return {state:"paused",label,windows:[],text:`${label}设备已停用`};
 if(!device.schedule_enabled)return {state:"unrestricted",label,windows:[],text:`${label}不限时段（全天可用）`};
 const windows=formatScheduleWindows(device.schedules);
 if(!windows.length)return {state:"empty",label,windows:[],text:`${label}暂未开放（无启用时段）`};
 return {state:"active",label,windows,text:`${label}${windows.map(w=>w.text).join(" · ")}`};
}

export function formatTvAllowedSchedule(
 tvSettings:{config?:{manual_block?:boolean;schedules?:ScheduleRuleLike[]}|null}|null|undefined,
):FormattedScheduleSummary {
 const label="允许时段：";
 if(!tvSettings?.config)return {state:"loading",label,windows:[],text:`${label}正在读取电视约定`};
 const windows=formatScheduleWindows(tvSettings.config.schedules);
 const manualBlock=Boolean(tvSettings.config.manual_block);
 if(manualBlock){
  if(windows.length){
   const suffix="家长已暂停观看";
   return {state:"paused",label,windows,suffix,text:`${label}${windows.map(w=>w.text).join(" · ")}（${suffix}）`};
  }
  return {state:"paused",label,windows:[],text:`${label}家长已暂停观看`};
 }
 if(!windows.length)return {state:"empty",label,windows:[],text:`${label}暂未开放（无启用时段）`};
 return {state:"active",label,windows,text:`${label}${windows.map(w=>w.text).join(" · ")}`};
}

/** Advisory UI only; PostgreSQL enforces the actual timezone-aware deadline. */
export function deviceScheduleReason(device:Pick<FamilyDevice,"schedule_enabled"|"schedules">,timezone:string,now:number|null):string {
 if(!device.schedule_enabled)return "";
 if(now===null)return "正在校准时间，稍等一下哦。";
 const {day,hour,minute}=zonedDateTimeParts(timezone,now);
 const prevDay=day===1?7:day-1;
 const minuteOfDay=hour*60+minute;
 const minutes=(s:string)=>Number(s.slice(0,2))*60+Number(s.slice(3,5));
 const allowed=(device.schedules||[]).some(s=>{
  if(!s||!s.enabled||!Array.isArray(s.days)||!HHMM.test(s.start)||!HHMM.test(s.end))return false;
  const start=minutes(s.start),end=minutes(s.end);
  return end>start?s.days.includes(day)&&minuteOfDay>=start&&minuteOfDay<end:
   end<start&&((s.days.includes(day)&&minuteOfDay>=start)||(s.days.includes(prevDay)&&minuteOfDay<end));
 });
 return allowed?"":"现在不在允许使用的时段内，兑换的时间会保留，等约定时间再开始哦。";
}

/** Remaining seconds until the latest currently-active allowed window ends, or null if not active. */
export function deviceScheduleWindowRemainingSeconds(
 device:Pick<FamilyDevice,"schedule_enabled"|"schedules">,
 timezone:string,
 now:number|null,
):number|null {
 if(!device.schedule_enabled||now===null)return null;
 const {day,hour,minute,second}=zonedDateTimeParts(timezone,now);
 const prevDay=day===1?7:day-1;
 const curSec=hour*3600+minute*60+second;
 const toSecs=(s:string)=>(Number(s.slice(0,2))*60+Number(s.slice(3,5)))*60;
 let maxRemaining:number|null=null;
 for(const s of device.schedules||[]){
  if(!s||!s.enabled||!Array.isArray(s.days)||!HHMM.test(s.start)||!HHMM.test(s.end))continue;
  const startSec=toSecs(s.start),endSec=toSecs(s.end);
  if(endSec>startSec){
   if(s.days.includes(day)&&curSec>=startSec&&curSec<endSec){
    const rem=endSec-curSec;
    maxRemaining=maxRemaining===null?rem:Math.max(maxRemaining,rem);
   }
  }else if(endSec<startSec){
   if(s.days.includes(day)&&curSec>=startSec){
    const rem=86400-curSec+endSec;
    maxRemaining=maxRemaining===null?rem:Math.max(maxRemaining,rem);
   }else if(s.days.includes(prevDay)&&curSec<endSec){
    const rem=endSec-curSec;
    maxRemaining=maxRemaining===null?rem:Math.max(maxRemaining,rem);
   }
  }
 }
 return maxRemaining;
}
