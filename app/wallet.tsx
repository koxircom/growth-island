"use client";
import { useTheme } from "./theme-provider";
import {ChildQuickSwitch} from "./child-quick-switch";
import {deviceScheduleReason,formatDeviceAllowedSchedule} from "@/lib/device-schedule";
import {AllowedScheduleSummary} from "./device-schedule-fields";
import {speakChildFeedback} from "@/lib/child-voice";
import {walletStartReason} from "@/lib/child-action-reasons";
import {TvWallet} from "./tv-wallet";
import {SwitchWallet} from "./switch-wallet";
import {PlayBackfillDialog} from "./play-backfill-modal";
import {calculatePlayCharge,formatAutoExchangeSummary,maxAutoExchangeSeconds,resolveDeviceExchangeRate,resolvedPlayRates,timerActivityTitle,type DeviceExchangeRate,type PlayActivityType} from "@/lib/play-agreement";
import {useEffect,useRef,useState} from "react";
import {BellRing,Clock,History,Play,Square,Plus,Star} from "lucide-react";
import {balance,type Child,type Dashboard,type DeviceUsage,type FamilyDevice,formatDuration,newestFirst} from "@/lib/model";
import {serverClock} from "@/lib/server-clock";
import {synchronizeServerClock,rpc} from "@/lib/client";
import {usageRemaining,usageChoices,usageExtensionChoices,usageCooldownRemaining,usageExtensionsLeft} from "@/lib/time-wallet";
import {enableCountdownSound,startCountdownAlarm,stopCountdownAlarm} from "@/lib/countdown-audio";
import {requestScreenWakeLock} from "@/lib/native-timer";
import {NativeTimerSync} from "./native-timer-sync";
type Mutate=(action:string,payload:Record<string,unknown>)=>Promise<any>;

type ActiveAlarmItem={kind:'timer'|'device_usage';id:string;text:string};

/** Stays mounted across child/page switches; only database-authorized, unacknowledged deadlines trigger alerts. */
export function WalletCountdownBridge({data}:{data:Dashboard}) {
 const latest=useRef(data);latest.current=data;
 const watched=useRef(new Map<string,{kind:'timer'|'device_usage';id:string;child_id:string;device_name:string;deadline_at:string;status:string}>()),played=useRef(new Set<string>());
 const [activeAlarms,setActiveAlarms]=useState<ActiveAlarmItem[]>([]);
 const hasActiveRunning=(data.device_usage_sessions||[]).some(u=>u.status==='running'&&!u.alarm_acked_at)||(data.timers||[]).some(t=>t.status==='running'&&!t.alarm_acked_at);
 useEffect(()=>{
  if(!hasActiveRunning)return;
  let active=true;
  let releaseWake:(()=>void)|null=null;
  const acquire=async()=>{
   if(!active||document.visibilityState==='hidden'||releaseWake)return;
   const rel=await requestScreenWakeLock();
   if(!active){rel?.();return;}
   releaseWake=rel;
  };
  const onVis=()=>{
   if(document.visibilityState==='hidden'){releaseWake?.();releaseWake=null;}
   else void acquire();
  };
  void acquire();
  document.addEventListener('visibilitychange',onVis);
  return()=>{active=false;document.removeEventListener('visibilitychange',onVis);releaseWake?.();};
 },[hasActiveRunning]);
 useEffect(()=>{
  setActiveAlarms(prev=>{
   if(!prev.length)return prev;
   const next=prev.filter(item=>{
    if(item.kind==='device_usage'){
     const u=(data.device_usage_sessions||[]).find(x=>x.id===item.id);
     return u&&u.status==='running'&&!u.alarm_acked_at;
    }
    const t=(data.timers||[]).find(x=>x.id===item.id);
    return t&&t.status==='running'&&!t.alarm_acked_at;
   });
   if(next.length===0&&prev.length>0)stopCountdownAlarm();
   return next.length===prev.length?prev:next;
  });
 },[data.timers,data.device_usage_sessions]);
 useEffect(()=>{
  let active=true,confirming=false,lastConfirmation=-Infinity;
  const tick=()=>{
   if(!active)return;
   for(const usage of latest.current.device_usage_sessions||[]){
    if(usage.status==='running'&&!usage.alarm_acked_at)watched.current.set(usage.id,{kind:'device_usage',id:usage.id,child_id:usage.child_id,device_name:usage.device_name,deadline_at:usage.deadline_at,status:usage.status});
    else watched.current.delete(usage.id);
   }
   for(const timer of latest.current.timers){
    if(timer.status==='running'&&!timer.alarm_acked_at)watched.current.set(timer.id,{kind:'timer',id:timer.id,child_id:timer.child_id,device_name:timerActivityTitle(timer),deadline_at:new Date(Date.parse(timer.started_at)+(timer.target_seconds+Number(timer.paused_seconds||0))*1000).toISOString(),status:timer.status});
    else watched.current.delete(timer.id);
   }
   const now=serverClock.now();if(now===null||document.visibilityState==='hidden')return;
   for(const usage of watched.current.values()){
    if(now>=Date.parse(usage.deadline_at)&&!played.current.has(usage.id)){
     if(!confirming&&performance.now()-lastConfirmation>=2000){
      confirming=true;lastConfirmation=performance.now();
      void (async()=>{
       await synchronizeServerClock();
       // Another browser may have extended, paused, stopped, or acknowledged the session.
       const fresh=await rpc<Dashboard>('get_dashboard');
       if(!active||document.visibilityState==='hidden')return;
       const newlyTriggered:ActiveAlarmItem[]=[];
       for(const candidate of watched.current.values()){
        const device=(fresh.device_usage_sessions||[]).find(u=>u.id===candidate.id);
        const normal=fresh.timers.find(t=>t.id===candidate.id);
        if(!device&&!normal)continue;
        const acked=device?Boolean(device.alarm_acked_at):Boolean(normal?.alarm_acked_at);
        if(acked||device?.status==='stopped'||normal?.status==='stopped'||normal?.status==='paused'){watched.current.delete(candidate.id);continue;}
        const deadline=device?Date.parse(device.deadline_at):Date.parse(normal!.started_at)+(normal!.target_seconds+Number(normal!.paused_seconds||0))*1000;
        if((serverClock.confirmed()??-Infinity)<deadline||played.current.has(candidate.id))continue;
        played.current.add(candidate.id);
        const child=fresh.children.find(c=>c.id===candidate.child_id);
        const msg=`${child?.nickname||'孩子'}的${candidate.device_name}时间到了，请保存进度并结束。`;
        newlyTriggered.push({kind:candidate.kind,id:candidate.id,text:msg});
       }
       if(newlyTriggered.length){
        startCountdownAlarm();
        setActiveAlarms(prev=>{
         const existing=new Set(prev.map(x=>x.id));
         return [...prev,...newlyTriggered.filter(x=>!existing.has(x.id))];
        });
        try{if(typeof window!=='undefined'&&'Notification' in window&&Notification.permission==='granted'){new Notification('⏰ 成长小岛倒计时结束',{body:newlyTriggered.map(x=>x.text).join(' ')});}}catch{}
       }
      })().catch(()=>{}).finally(()=>{confirming=false;});
     }
    }
   }
  };
  const sync=async()=>{try{await synchronizeServerClock();}catch{}finally{tick();}};
  const resume=()=>{if(document.visibilityState!=='hidden'){serverClock.invalidate();void sync();}};
  const timer=setInterval(tick,250),calibration=setInterval(()=>{if(document.visibilityState!=='hidden')void sync();},30000);
  void sync();
  document.addEventListener('visibilitychange',resume);window.addEventListener('pageshow',resume);
  return()=>{active=false;clearInterval(timer);clearInterval(calibration);document.removeEventListener('visibilitychange',resume);window.removeEventListener('pageshow',resume);stopCountdownAlarm();};
 },[]);
 const acknowledge=()=>{
  const itemsToAck=activeAlarms.map(({kind,id})=>({kind,id}));
  for(const item of itemsToAck){played.current.add(item.id);watched.current.delete(item.id);}
  stopCountdownAlarm();
  setActiveAlarms([]);
  if(itemsToAck.length){
   void fetch('/api/timer-alarm-ack',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({items:itemsToAck})}).catch(()=>{});
  }
 };
 return activeAlarms.length?<div className="countdown-alarm-overlay" role="alertdialog" aria-modal="true" aria-label="倒计时时间到了"><div className="countdown-alarm-card"><span className="countdown-alarm-bell" aria-hidden="true"><BellRing size={30}/></span>{activeAlarms.map(item=><strong key={item.id}>{item.text}</strong>)}<p className="small">网页正在持续响铃提醒，点下方按钮后所有设备都将不再弹出。</p><button type="button" className="primary" onClick={acknowledge}>停止响铃（我知道了）</button></div></div>:null;
}

export function TimeWallet({data,child,busy,mutate,parentUnlocked=false}:{data:Dashboard;child:Child;busy:boolean;mutate:Mutate;parentUnlocked?:boolean}) {
 const {copy}=useTheme();
 const [,tick]=useState(0),[choices,setChoices]=useState<Record<string,number>>({}),[feedback,setFeedback]=useState<{id:string;text:string}|null>(null);
 const [backfillModal,setBackfillModal]=useState<{activityType:PlayActivityType;deviceId:string|null;deviceName:string}|null>(null);
 useEffect(()=>{const timer=setInterval(()=>tick(n=>n+1),250);return()=>clearInterval(timer);},[]);
 const now=serverClock.now();
 const childStars=balance(data,child.id);
 const live=(data.device_usage_sessions||[]).find(u=>u.child_id===child.id&&u.status==='running');
 const boundSwitchId=data.switch_settings?.enabled?data.switch_settings.device_id:null;
 const devices=(data.devices||[]).filter(d=>d.active||d.id===live?.device_id||Number((data.device_time_balances||[]).find(b=>b.child_id===child.id&&b.device_id===d.id)?.balance_seconds)>0);
 const rates=resolvedPlayRates(data);
 const pendingBackfills=(data.time_backfill_requests||[]).filter(b=>b.child_id===child.id&&b.status==='pending');
 const approvedBackfills=(data.time_backfill_requests||[]).filter(b=>b.child_id===child.id&&b.status==='approved');
 type WalletRecord={kind:'usage';id:string;at:string;title:string;duration:string;status:string}|{kind:'backfill';id:string;at:string;title:string;duration:string;detail:string};
 const history:WalletRecord[]=newestFirst([
  ...(data.device_usage_sessions||[]).filter(u=>u.child_id===child.id&&u.status!=='running').map(u=>({
   kind:'usage' as const,
   id:u.id,
   at:u.started_at,
   title:u.device_name,
   duration:`已用 ${formatDuration(Number(u.actual_seconds||0))}`,
   status:u.status==='completed'?'时间用完':'提前结束，余量已退回',
  })),
  ...approvedBackfills.map(b=>{
   const invMins=Math.floor(Number(b.inventory_seconds_used||0)/60);
   const parts:string[]=[];
   if(invMins>0)parts.push(`扣库存 ${invMins} 分钟`);
   if(b.stars_charged>0)parts.push(`扣 ${b.stars_charged} ★`);
   if(b.reason)parts.push(b.reason);
   return {
    kind:'backfill' as const,
    id:b.id,
    at:b.created_at,
    title:b.activity_label,
    duration:`${Math.max(1,Math.round(Number(b.duration_seconds)/60))} 分钟`,
    detail:parts.join(' · ')||'已补记扣减',
   };
  }),
 ],x=>x.at).slice(0,10);
 return <section className="panel time-wallet" aria-label={`${child.nickname}的奖励时间`}>
  <div className="panel-heading"><div><h2><Clock size={21}/> {child.nickname}的奖励时间</h2><p>开始后才扣减，忘记计时可「补记」。</p></div></div>
  {!devices.length&&<p className="muted">先{copy.rewardsLinkLabel}兑换时间。</p>}
  <div className="reward-grid wallet-grid">
<TvWallet data={data} child={child} busy={busy} mutate={mutate}/>
   <SwitchWallet data={data} child={child} busy={busy} mutate={mutate}/>
   {devices.filter(device=>device.id!==data.tv_settings?.device_id&&device.id!==boundSwitchId).map(device=>{
    const available=Number((data.device_time_balances||[]).find(b=>b.child_id===child.id&&b.device_id===device.id)?.balance_seconds||0);
    const running=live?.device_id===device.id?live:null;
    const exchangeRate=resolveDeviceExchangeRate(data,device.id,child.id);
    const maxSelectable=maxAutoExchangeSeconds(available,childStars,exchangeRate,10800);
    const options=[...new Set([...usageChoices(maxSelectable),...[available,900,1800,2700,3600].filter(n=>n>0&&n<=maxSelectable)])].sort((a,b)=>a-b);
    const defaultPref=available>=900?900:available>0?available:Math.min((exchangeRate?.default_minutes||45)*60,maxSelectable);
    const preferred=choices[device.id]??defaultPref;
    const selected=options.includes(preferred)?preferred:(options.filter(v=>v<=preferred).at(-1)||options[0]||0);
    const charge=exchangeRate&&selected>0?calculatePlayCharge(selected,available,exchangeRate,childStars):null;
    const autoExchangeHint=charge&&selected>available?formatAutoExchangeSummary(charge):'';
    const canAutoExchange=Boolean(exchangeRate&&maxSelectable>0);
    const left=running?usageRemaining(running,now):null;
    const cooldown=usageCooldownRemaining(data.device_usage_sessions||[],child.id,device.id,now);
    const rawBlocked=deviceScheduleReason(device,data.family.timezone,now)||walletStartReason({active:device.active,available,hasLive:!!live,cooldown,selected,canAutoExchange});
    const blocked=(available<=0&&!canAutoExchange&&exchangeRate)?'可用时间和星星都还不够，先去攒星星吧。':(charge&&!charge.affordable?autoExchangeHint:rawBlocked);
    const devicePendingBackfills=pendingBackfills.filter(b=>b.device_id===device.id||(device.name==='平板'&&b.activity_type==='tablet'&&!b.device_id));
    const matchedRate=rates.find(r=>r.device_id===device.id)||(device.name==='平板'?rates.find(r=>r.activity_type==='tablet'):rates.find(r=>r.activity_type==='tablet'));
    const deviceSchedule=formatDeviceAllowedSchedule(device);
    return <article className="reward-card wallet-card" key={device.id}>
     <h3>{device.name}{!device.active&&<small> · 已停用</small>}</h3>
     <p>可用时间 <strong>{formatDuration(available)}</strong></p>
     {running?<div className="wallet-running-panel">
      <div className="timer-number" role="timer" aria-label={`${device.name}奖励剩余时间`}>{left===null?'校准中…':formatDuration(left)}</div>
      <p>{left===0?'时间到了，记录正在自动结算。':'正在使用，切换页面或锁屏也会继续计时。'}</p>
      {device.schedule_enabled&&<AllowedScheduleSummary summary={deviceSchedule}/>}
      <UsageExtension key={running.id} usage={running} device={device} timezone={data.family.timezone} available={available} childStars={childStars} exchangeRate={exchangeRate} enabled={device.active} busy={busy} mutate={mutate}/>
      <button className="secondary" disabled={busy} onClick={()=>void mutate('device_time_stop',{id:running.id}).then(result=>{if(result)speakChildFeedback('已经结束啦，没用完的时间已退回。')})}><Square size={17}/>结束并退回未用时间</button>
      <NativeTimerSync remainingSeconds={Math.max(1,left??running.reserved_seconds)} label={`${child.nickname}${device.name}`} running compact/>
     </div>:<>
      <div className="wallet-status" role="status"><p>{(feedback?.id===device.id?feedback.text:blocked||(device.schedule_enabled?"允许时段内可用":"可直接用库存或自动扣星开始")).replaceAll("奖励小屋",copy.rewardHeading)}</p>{autoExchangeHint&&<p className="small">{autoExchangeHint}</p>}<AllowedScheduleSummary summary={deviceSchedule}/></div>
      <label className="field"><span>本次时长</span><select aria-label={`${device.name}本次使用时间`} disabled={!options.length||!!live} value={selected||''} onChange={e=>setChoices(v=>({...v,[device.id]:Number(e.target.value)}))}>
       {!options.length&&<option value="">暂无可用时间</option>}
       {options.map(seconds=><option key={seconds} value={seconds}>{formatDuration(seconds)}{seconds===available&&available>0?'（全部剩余）':''}</option>)}
      </select></label>
      <div className="wallet-action wallet-action-stack">
       <button className="primary" disabled={busy} aria-disabled={!!blocked||busy} data-explainable={!!blocked} onClick={()=>{
        if(blocked){setFeedback({id:device.id,text:blocked});speakChildFeedback(blocked);return;}
        setFeedback(null);
        // Audio resume starts inside the gesture, before the HTTP promise.
        void enableCountdownSound(false);
        void mutate('device_time_start',{child_id:child.id,device_id:device.id,seconds:selected}).then(result=>{if(result){const text='计时开始啦，记得按约定结束哦。';setFeedback({id:device.id,text});speakChildFeedback(text);}});
       }}><Play size={17}/>开始计时</button>
       <button
        type="button"
        className="secondary wallet-backfill-btn"
        disabled={busy}
        onClick={()=>setBackfillModal({
         activityType: matchedRate?.activity_type || 'tablet',
         deviceId: device.id,
         deviceName: device.name,
        })}
       ><History size={16}/>补记已玩时间</button>
       {devicePendingBackfills.map(b=>(
        <div className="wallet-pending-backfill" key={b.id}>
         <span>待确认补记 {Math.max(1,Math.round(b.duration_seconds/60))} 分钟</span>
         <button type="button" className="text-button" disabled={busy} onClick={()=>void mutate('time_backfill_withdraw',{id:b.id})}>撤回</button>
        </div>
       ))}
      </div>
     </>}
    </article>;
   })}
  </div>
  <details className="wallet-help"><summary>计时说明</summary><p>电视确认后计时，其他设备仅记录时间。提前结束退回余量；忘记提前开始可使用「补记已玩时间」，默认提交给家长确认，并优先扣库存、不足按比例扣星星。</p></details>
  <h3>奖励时间使用记录</h3>
  {!history.length?<p className="muted">开始使用或确认补记后，记录会保存在这里。</p>:history.map(item=>(
   <div className="history-row" key={`${item.kind}-${item.id}`}>
    <div>
     <strong>{item.title}{item.kind==='backfill'&&<> <span className="status-pill is-backfill">补记</span></>}</strong>
     <small>{new Intl.DateTimeFormat('zh-CN',{timeZone:data.family.timezone,month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(item.at))}</small>
    </div>
    <span>{item.duration}</span>
    <span>{item.kind==='backfill'?item.detail:item.status}</span>
   </div>
  ))}
  {backfillModal && (
   <PlayBackfillDialog
    data={data}
    initialChildId={child.id}
    initialActivityType={backfillModal.activityType}
    initialDeviceId={backfillModal.deviceId}
    initialDeviceName={backfillModal.deviceName}
    parentUnlocked={parentUnlocked}
    busy={busy}
    mutate={mutate}
    close={()=>setBackfillModal(null)}
   />
  )}
 </section>;
}

function UsageExtension({usage,device,timezone,available,childStars,exchangeRate,enabled,busy,mutate}:{usage:DeviceUsage;device:FamilyDevice;timezone:string;available:number;childStars:number;exchangeRate:DeviceExchangeRate|null;enabled:boolean;busy:boolean;mutate:Mutate}) {
 const {copy}=useTheme();
 const [selected,setSelected]=useState(60),[confirmation,setConfirmation]=useState<number|null>(null);
 const maxExtSelectable=maxAutoExchangeSeconds(available,childStars,exchangeRate,Math.max(0,10800-usage.reserved_seconds));
 const options=usageChoices(maxExtSelectable);
 const amount=options.includes(selected)?selected:options[0]||0;
 const extCharge=exchangeRate&&amount>0?calculatePlayCharge(amount,available,exchangeRate,childStars):null;
 const confirmCharge=exchangeRate&&confirmation?calculatePlayCharge(confirmation,available,exchangeRate,childStars):null;
 const confirmWithinBudget=confirmation!==null&&(confirmation<=available||Boolean(confirmCharge?.affordable));
 const extensionsLeft=usageExtensionsLeft(usage);
 const now=serverClock.now(),expired=extensionsLeft===0||!enabled||now===null||now>=Date.parse(usage.deadline_at);
 const reason=deviceScheduleReason(device,timezone,now)||(!enabled?"这个奖励暂时停用啦，请家长帮忙看看。":extensionsLeft===0?"这次的追加次数已经用完啦，按约定结束后休息一下吧。":now===null?"正在校准时间，稍等一下哦。":now>=Date.parse(usage.deadline_at)?"这次时间已经到了，等记录结算后再看看吧。":!amount?`可用时间和星星还不够追加，或已达 180 分钟上限。`:"");
 return <div className="usage-extension">
  <p className="small">{usage.max_extensions===undefined||usage.max_extensions>20?"此会话保留原追加约定":`本次还可追加 ${extensionsLeft} 次`}；结束后休息 {Math.round(Number(usage.cooldown_seconds||0)/60)} 分钟。</p>
  {confirmation===null?<>
   <label className="field"><span>追加时长（不足自动兑星）</span><select aria-label={usage.device_name+'追加时长'} value={amount||''} disabled={busy||expired||!options.length} onChange={e=>setSelected(Number(e.target.value))}>
    {!options.length&&<option value="">暂无可追加时间</option>}
    {options.map(n=><option key={n} value={n}>{formatDuration(n)}</option>)}
   </select></label>
   {extCharge&&amount>available&&<p className="small">{formatAutoExchangeSummary(extCharge)}</p>}
   <button className="secondary" disabled={busy} aria-disabled={busy||!!reason} data-explainable={!!reason} onClick={()=>{if(reason){speakChildFeedback(reason);return;}setConfirmation(amount);speakChildFeedback("要追加这段时间吗？确认后会延长本次结束时间。");}}>追加本次时间</button>
   {!options.length&&<p className="small">可用时间与星星不足，或本次总时间已达 180 分钟上限。</p>}
  </>:<div role="group" aria-label="确认追加本次时间">
   <p>{confirmCharge&&confirmation>available?`确认追加 ${formatDuration(confirmation)}？${formatAutoExchangeSummary(confirmCharge)}，延长本次结束时间。`:`确认追加 ${formatDuration(confirmation)}？将预留已有余额，延长本次结束时间，不重新开始计时。`}</p>
   <div className="button-row"><button className="secondary" disabled={busy} onClick={()=>setConfirmation(null)}>取消追加</button><button className="primary" disabled={busy||expired||!!deviceScheduleReason(device,timezone,now)||!confirmWithinBudget||confirmation+usage.reserved_seconds>10800} onClick={async()=>{const result=await mutate('device_time_extend',{id:usage.id,seconds:confirmation});if(result){setConfirmation(null);speakChildFeedback("已经追加好了，结束后记得休息哦。");}}}>确认追加时间</button></div>
  </div>}
 </div>;
}

/** Sound is controlled only by the persistent navigation switch. */
export function CountdownSoundControls() { return null; }

export function DevicesPanel({data,edit}:{data:Dashboard;edit:(modal:any)=>void}) {
 return <section><div className="panel-heading"><h3>奖励时间设备</h3><button className="secondary" onClick={()=>edit({kind:'device',item:{name:'',active:true}})}><Plus size={17}/>添加设备名称</button></div>
 <p className="small">这里只区分电视、游戏机等时间余额，不连接设备或改变家里的网络。</p>
 {(data.devices||[]).map(d=><div className="admin-row" key={d.id}><strong>{d.name}</strong><span>{d.active?'启用':'停用（保留余额）'}</span><button className="text-button" onClick={()=>edit({kind:'device',item:d})}>编辑设备</button></div>)}</section>;
}

export function ManualStarsForm({data,initialChild,busy,error,mutate,close}:{data:Dashboard;initialChild?:string;busy:boolean;error:string;mutate:Mutate;close:()=>void}) {
 const [draft,setDraft]=useState<{child_id:string;amount:number;reason:string}|null>(null);
 const [form,setForm]=useState({child_id:initialChild||data.children[0]?.id||'',amount:'1',reason:''});
 const child=data.children.find(c=>c.id===(draft?.child_id||form.child_id));
 return <>
 {error&&<p className="error" role="alert">{error}</p>}
 {!draft?<form onSubmit={e=>{e.preventDefault();setDraft({child_id:form.child_id,amount:Number(form.amount),reason:form.reason.trim()});}}>
  <ChildQuickSwitch children={data.children} value={form.child_id} onChange={id=>setForm({...form,child_id:id})} label="给哪个孩子"/>
  <label className="field"><span>增加星星（正整数）</span><input name="amount" type="number" min="1" max="10000" step="1" required value={form.amount} onChange={e=>setForm({...form,amount:e.target.value})}/></label>
  <label className="field"><span>鼓励原因</span><input name="reason" required maxLength={300} value={form.reason} onChange={e=>setForm({...form,reason:e.target.value})}/></label>
  <p className="small">只增加，不扣减。填写具体的努力或帮助，记录会保留。</p>
  <div className="dialog-actions"><button type="button" className="secondary" onClick={close}>取消</button><button className="primary" disabled={busy||!form.reason.trim()}>下一步：确认加星</button></div>
 </form>:<>
  <h3><Star size={22}/> 给{child?.nickname}增加 {draft.amount} 颗星星</h3><p>原因：{draft.reason}</p><p className="small">确认后写入这个孩子的余额和家长鼓励记录，不会自动批准兑换。</p>
  <div className="dialog-actions"><button className="secondary" disabled={busy} onClick={()=>setDraft(null)}>返回修改</button><button className="primary" disabled={busy} onClick={async()=>{const result=await mutate('manual_star_grant',draft);if(result)close();}}>确认增加星星</button></div>
 </>}
 </>;
}
