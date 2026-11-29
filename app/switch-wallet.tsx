"use client";
import {RuleSpeaker} from "./rule-speaker";
import {SWITCH_HELP_TEXT} from "@/lib/child-audio-manifest";
import {UNKNOWN_WALLET_TIME,walletVoiceGate,dashboardWalletBalance} from "@/lib/wallet-start-balance";
import {useEffect,useState,useRef} from "react";
import {Play,Square} from "lucide-react";
import {speakChildFeedback} from "@/lib/child-voice";
import {balance,formatDuration,type Child,type Dashboard,type SwitchSession,type SwitchStatus} from "@/lib/model";
import {calculatePlayCharge,formatAutoExchangeSummary,maxAutoExchangeSeconds,resolveDeviceExchangeRate} from "@/lib/play-agreement";
import {switchChildStatusHint} from "@/lib/switch-status";
import {serverClock} from "@/lib/server-clock";
import {deviceScheduleReason,deviceScheduleWindowRemainingSeconds,formatDeviceAllowedSchedule} from "@/lib/device-schedule";
import {AllowedScheduleSummary} from "./device-schedule-fields";
import {switchActiveSessionForBinding,switchCanQueue,switchHostHasUnmatchedSession,switchHostSleeping,switchSessionView,switchWalletActionState} from "@/lib/switch-wallet";

type Mutate=(action:string,payload:Record<string,unknown>)=>Promise<any>;
type Confirmation={kind:"start"|"extend"|"stop";seconds?:number;sessionId?:string;bindingId?:string|null};
type SwitchConsole={binding_id:string;label:string;enabled:boolean;online:boolean;status?:SwitchStatus|null};
type SwitchDashboard=Dashboard&{switch_consoles?:SwitchConsole[]|null};
type SwitchSessionWithBinding=SwitchSession&{binding_id?:string|null};

function sessionBindingId(session:SwitchSession|null|undefined) {
 const bindingId=(session as SwitchSessionWithBinding|undefined)?.binding_id;
 return typeof bindingId==="string"&&bindingId.trim()?bindingId:null;
}

function uniqueSwitchConsoles(value:SwitchConsole[]) {
 const seen=new Set<string>();
 return value.filter(console=>{
  const bindingId=console.binding_id.trim();
  if(!bindingId||seen.has(bindingId))return false;
  seen.add(bindingId);return true;
 });
}

function consoleTabStatus(
 console:SwitchConsole,
 sessions:SwitchSession[],
 deviceId:string,
 childId:string,
 children:Child[],
 now:number|null,
 online:boolean,
) {
 if(!console.enabled)return "已停用";
 const session=switchActiveSessionForBinding(sessions,deviceId,console.binding_id);
 if(session){
  const parentFree=Boolean((session as {parent_free?:boolean}).parent_free);
  if(parentFree)return "家长放行中";
  if(session.pending||session.state==="pending")return "发送中";
  if(session.child_id===childId){
   const view=switchSessionView(session,console.status||null,now,online);
   return view.remaining_seconds!==null?formatDuration(view.remaining_seconds):"使用中";
  }
  const other=children.find(candidate=>candidate.id===session.child_id);
  return other?`${other.nickname}中`:"占用中";
 }
 return console.online?"在线":"离线";
}

export function switchMinuteChoices(availableSeconds:number,grantedSeconds:number|string=0) {
 const available=Number(availableSeconds),granted=Number(grantedSeconds);
 const maxSeconds=Number.isFinite(available)&&Number.isFinite(granted)?Math.min(Math.max(0,Math.floor(available)),Math.max(0,10800-Math.max(0,granted))):0;
 const fullMinutes=Math.floor(maxSeconds/60);
 const choices=Array.from({length:fullMinutes},(_,index)=>(index+1)*60);
 if(maxSeconds>fullMinutes*60)choices.push(maxSeconds);
 return choices;
}

/** Device-authoritative Switch allocation. Supports switching freely across Switch 1 / Switch 2. */
export function SwitchWallet({data,child,busy,mutate}:{data:Dashboard;child:Child;busy:boolean;mutate:Mutate}) {
 const dashboard=data as SwitchDashboard;
 const scope=useRef({key:child.id+":"+dashboard.switch_settings?.device_id,generation:0});
 const key=child.id+":"+dashboard.switch_settings?.device_id;
 if(scope.current.key!==key)scope.current={key,generation:scope.current.generation+1};
 const inFlight=useRef(false);
 const guardedMutate=async(a:string,p:Record<string,unknown>)=>{if(inFlight.current)return;inFlight.current=true;const generation=scope.current.generation;try{const r=await mutate(a,p);return scope.current.generation===generation?r:undefined;}finally{inFlight.current=false;}};
 const settings=dashboard.switch_settings;
 const [confirmation,setConfirmation]=useState<Confirmation|null>(null);
 const [message,setMessage]=useState("");
 const [selectedBindingId,setSelectedBindingId]=useState<string|null>(null);
 const [selectedSeconds,setSelectedSeconds]=useState<number|null>(null);
 const [now,setNow]=useState<number|null>(serverClock.now());
 const [online,setOnline]=useState(true);
 useEffect(()=>{
  const refresh=()=>{setNow(serverClock.now());setOnline(navigator.onLine);};
  refresh();
  const timer=setInterval(refresh,1000);
  window.addEventListener("online",refresh);window.addEventListener("offline",refresh);
  return()=>{clearInterval(timer);window.removeEventListener("online",refresh);window.removeEventListener("offline",refresh);};
 },[]);
 useEffect(()=>{setConfirmation(null);setMessage("");setSelectedBindingId(null);setSelectedSeconds(null);},[child.id,settings?.device_id]);
 if(!settings?.enabled)return null;
 const device=dashboard.devices?.find(device=>device.id===settings.device_id);
 const deviceName=device?.name||"Switch";
 const hasConsoleList=Object.prototype.hasOwnProperty.call(dashboard,"switch_consoles");
 const rawConsoles=dashboard.switch_consoles;
 const switchConsoles=uniqueSwitchConsoles(hasConsoleList?
  (Array.isArray(rawConsoles)?rawConsoles.filter(console=>console&&typeof console.binding_id==="string"&&typeof console.label==="string"&&typeof console.enabled==="boolean"&&typeof console.online==="boolean"):[]):
  [{binding_id:settings.binding_id,label:deviceName,enabled:true,online:true}]);
 const selectableSwitchConsoles=switchConsoles.filter(console=>console.enabled);
 const sessions=dashboard.switch_sessions||[];
 const activeChildSessions=sessions.filter(session=>session.device_id===settings.device_id&&!(session as {parent_free?:boolean}).parent_free&&session.child_id===child.id&&session.state!=="ended");
 const defaultBindingId=selectableSwitchConsoles.length===1
  ?(selectableSwitchConsoles.find(console=>console.binding_id===settings.binding_id)?.binding_id||selectableSwitchConsoles[0]?.binding_id||null)
  :(activeChildSessions.length>0?(sessionBindingId(activeChildSessions[0])||settings.binding_id):null);
 const targetBindingId=selectedBindingId!==null?selectedBindingId:defaultBindingId;
 const targetConsole=targetBindingId?switchConsoles.find(console=>console.binding_id===targetBindingId)||null:null;
 const rawBalance=dashboardWalletBalance(dashboard.device_time_balances,child.id,settings.device_id);
 const available=Number(rawBalance??0);
 const childStars=balance(dashboard,child.id);
 const exchangeRate=resolveDeviceExchangeRate(dashboard,settings.device_id,child.id);
 const live=switchActiveSessionForBinding(sessions,settings.device_id,targetBindingId);
 const parentFree=Boolean(live&&(live as {parent_free?:boolean}).parent_free);
 const mine=!!live&&!parentFree&&live.child_id===child.id;
 const targetLabel=targetConsole?.label||(live?"当前主机":"Switch");
 const other=!!live&&!mine&&!parentFree?dashboard.children.find(candidate=>candidate.id===live.child_id):null;
 const otherName=other?.nickname||"另一位孩子";
 const status=hasConsoleList?(targetConsole?.status||((switchConsoles.length===1)?dashboard.switch_status||null:null)):dashboard.switch_status||null;
 const view=switchSessionView(live,status,now,online);
 const snapshot=view.snapshot;
 const hostWithoutSession=!live&&view.fresh&&switchHostHasUnmatchedSession(snapshot);
 const hostSleeping=switchHostSleeping(snapshot);
 const deviceInactive=device?.active===false;
 const maxSessionAdd=Math.max(0,10800-(mine&&live?Number(live.granted_seconds):0));
 const maxSelectableSeconds=maxAutoExchangeSeconds(available,childStars,exchangeRate,maxSessionAdd);
 const options=switchMinuteChoices(maxSelectableSeconds,0);
 const defaultPref=available>=900?900:available>0?available:Math.min((exchangeRate?.default_minutes||15)*60,maxSelectableSeconds);
 const preferred=selectedSeconds??defaultPref;
 const selected=options.includes(preferred)?preferred:options.filter(value=>value<=preferred).at(-1)||options[0]||0;
 const charge=exchangeRate&&selected>0?calculatePlayCharge(selected,available,exchangeRate,childStars):null;
 const autoExchangeHint=charge&&selected>available?formatAutoExchangeSummary(charge):"";
 const balanceGate=rawBalance===undefined
  ?UNKNOWN_WALLET_TIME
  :(available<=0&&!exchangeRate
   ?walletVoiceGate(rawBalance,dashboard.redemptions,child.id,settings.device_id)
   :(maxSelectableSeconds<=0
    ?(maxSessionAdd<=0?"已达单次 3 小时上限，可先结束使用。":"可用时间与星星均不足，先去攒星星吧。")
    :(charge&&!charge.affordable?autoExchangeHint:"")));
 const childIssueHint=switchChildStatusHint({
  online:targetConsole?.online,
  reason:snapshot?.reason,
  nativeVerified:snapshot?.native_verified,
  nativeError:snapshot?.native_read_result,
  temporaryOverride:snapshot?.native_temporary_override,
  lastResult:live?.last_result,
 });
 const timezone=dashboard.family?.timezone||"Asia/Shanghai";
 const scheduleReason=device?deviceScheduleReason(device,timezone,now):"";
 const windowRemaining=device?deviceScheduleWindowRemainingSeconds(device,timezone,now):null;
 const currentRemainingOnHost=mine&&live?(view.remaining_seconds??Math.max(0,Number(live.granted_seconds)-Number(live.consumed_seconds||0))):0;
 const scheduleExceedsWindow=Boolean(device?.schedule_enabled&&!scheduleReason&&windowRemaining!==null&&selected>0&&(mine&&live?currentRemainingOnHost+selected>windowRemaining:selected>windowRemaining));
 const scheduleBlockMessage=scheduleReason||(scheduleExceedsWindow?`允许时段仅剩 ${Math.max(1,Math.floor((windowRemaining||0)/60))} 分钟，请缩短时长。`:"");
 const scheduleBlocked=Boolean(scheduleBlockMessage);
 const switchSchedule=formatDeviceAllowedSchedule(device);
 const exceedsCap=selected+(mine&&live?Number(live.granted_seconds):0)>10800;
 const hostReady=view.ready&&(targetConsole?.online!==false);
 const hasStartHost=!!targetBindingId&&!!targetConsole?.enabled;
 const hasSessionHost=!!live&&!!targetBindingId;
 const hostOffline=targetConsole?.online===false;
 const canQueueWhileHostUnavailable=switchCanQueue({
  online,ready:hostReady,pending:view.pending,hasLive:!!live,mine,other:!!other||parentFree,
  hostWithoutSession,deviceActive:!deviceInactive&&(hasStartHost||hasSessionHost),scheduleUnsupported:false,scheduleBlocked,selected,
 });
 const queueReason=hostOffline?`${targetLabel} 没开机，开机联网后会自动开始。`:`${targetLabel} 正在连接中，马上好。`;
 const notReadyReason=balanceGate||(exceedsCap?"每次最多 3 小时哦。":"")||(!online?"网络断开了，连上网再试吧。":
  deviceInactive?`${deviceName} 已停用。`:
  !live&&!targetConsole?"请选择 Switch 主机":
  !live&&targetConsole&&!targetConsole.enabled?`${targetLabel} 已停用，请换另一台。`:
  parentFree?`${targetLabel} 家长正在放行中。`:
  scheduleBlockMessage?scheduleBlockMessage:
  !hostReady?
   (canQueueWhileHostUnavailable?queueReason:`正在连接 ${targetLabel}…`):
  hostWithoutSession?`正在同步 ${targetLabel}，请稍等几秒。`:
  !selected?(mine&&live&&Number(live.granted_seconds)>=10800?"这次已经满了 3 小时，可先结束使用。":"暂无可用时间。"):"");
 const blocked=exceedsCap||!!balanceGate||!!other||parentFree||!!hostWithoutSession||!!view.pending||scheduleBlocked||(!live&&!hasStartHost)||(!canQueueWhileHostUnavailable&&!!notReadyReason);
 const actionState=switchWalletActionState({pending:view.pending,parentFree,other:!!other,hostWithoutSession,liveMine:Boolean(live&&mine),blocked,targetLabel,otherName,notReadyReason});
 const parentFreeExhausted=Boolean(parentFree&&live&&Number(live.granted_seconds||0)>0&&(live.remote?.remaining_seconds===0||Number(live.consumed_seconds||0)>=Number(live.granted_seconds||0)));
 const confirmAmount=confirmation?.seconds||0;
 const confirmCharge=exchangeRate&&confirmAmount>0?calculatePlayCharge(confirmAmount,available,exchangeRate,childStars):null;
 const confirmWithinWallet=confirmAmount>0&&(confirmAmount<=available||(Boolean(confirmCharge?.affordable)&&confirmAmount<=maxSelectableSeconds));
 const confirmWithinCap=confirmation?.kind==="extend"?!!live&&Number(live.granted_seconds)+confirmAmount<=10800:confirmAmount<=10800;
 const confirmationBindingStable=!!confirmation&&confirmation.bindingId===targetBindingId;
 const confirmReady=confirmation?.kind==="stop"?!!live&&confirmationBindingStable&&!view.pending&&live.id===confirmation.sessionId:(
  !!confirmation&&confirmationBindingStable&&!balanceGate&&online&&(hostReady||canQueueWhileHostUnavailable)&&!view.pending&&!deviceInactive&&!scheduleBlocked&&confirmWithinWallet&&confirmWithinCap&&(!other&&!parentFree&&!hostWithoutSession)&&
  (confirmation.kind==="start"?hasStartHost:hasSessionHost)&&
  (confirmation.kind==="start"?!live:!!live&&live.id===confirmation.sessionId)
 );
 const explain=(text:string)=>{setMessage(text);speakChildFeedback(text);};
 const send=async(kind:"start"|"extend",seconds:number,sessionId?:string,expectedBindingId?:string|null)=>{
  if(balanceGate){explain(balanceGate);return;}
  const sendCharge=exchangeRate&&seconds>0?calculatePlayCharge(seconds,available,exchangeRate,childStars):null;
  const affordableSeconds=seconds>0&&(seconds<=available||(Boolean(sendCharge?.affordable)&&seconds<=maxSelectableSeconds));
  const queueWhileHostUnavailable=!hostReady&&canQueueWhileHostUnavailable;
  if(!online||expectedBindingId!==targetBindingId||(!hostReady&&!queueWhileHostUnavailable)||view.pending||deviceInactive||scheduleBlocked||!!other||hostWithoutSession||(!targetBindingId||(kind==="start"&&!hasStartHost)||(kind==="extend"&&!hasSessionHost))||!affordableSeconds||seconds>10800||
   (kind==="start"&&!!live)||(kind==="extend"&&(!live||live.id!==sessionId||Number(live.granted_seconds)+seconds>10800))){
   explain(!online?"网络断开了，连上网再试吧。":expectedBindingId!==targetBindingId?"主机已切换，请重新确认。":deviceInactive?`${deviceName} 已停用。`:scheduleBlocked?notReadyReason:!targetBindingId||(!hasStartHost&&kind==="start")?"请选择可用的 Switch 主机。":!hostReady&&!queueWhileHostUnavailable?`${targetLabel} 正在连接，请稍后再试。`:"时长或余额已变化，请重新选择。");
   return;
  }
  const action=kind==="start"?"device_time_start":"device_time_extend";
  const payload=kind==="start"?{child_id:child.id,device_id:settings.device_id,binding_id:targetBindingId,seconds}:{id:live!.id,seconds};
  const result=await guardedMutate(action,payload);
  if(result){setConfirmation(null);explain(queueWhileHostUnavailable?`已排队，${targetLabel} 开机联网后会开始。`:`正在通知 ${targetLabel}…`);}
 };
 const stop=async()=>{
  if(!live)return;
  const cancellingPending=view.pending;
  const result=await guardedMutate("device_time_stop",{id:live.id});
  if(result){setConfirmation(null);explain(cancellingPending?"已取消，时间已退回。":`已结束 ${targetLabel}，没用完的时间已退回。`);}
 };
 const hostOptions=targetBindingId&&!switchConsoles.some(console=>console.binding_id===targetBindingId)?
  [...switchConsoles,{binding_id:targetBindingId,label:targetLabel,enabled:true,online:targetConsole?.online!==false}]:switchConsoles;
 return <article className="reward-card wallet-card switch-wallet-card" aria-label={`${child.nickname}的Switch奖励时间`}>
  <div className="reward-title"><h3>{deviceName}</h3><RuleSpeaker label="Switch使用" text={SWITCH_HELP_TEXT}/></div>
  <p>可用时间 <strong>{formatDuration(available)}</strong></p>
  <div className="wallet-status" role="status">
   <div className="switch-console-tabs" role="group" aria-label={`${child.nickname}选择Switch主机`}>
    {hostOptions.map(console=>{
     const isActive=targetBindingId===console.binding_id;
     const badge=consoleTabStatus(console,sessions,settings.device_id,child.id,dashboard.children,now,online);
     return <button key={console.binding_id} type="button" className={`switch-console-tab${isActive?" is-active":""}`} aria-pressed={isActive} disabled={busy||!console.enabled} onClick={()=>{setConfirmation(null);setMessage("");setSelectedBindingId(console.binding_id);}}>
      <span>{console.label}</span>
      <small className="switch-console-tab-status">{badge}</small>
     </button>;
    })}
   </div>
   {message&&<p className="child-action-feedback">{message}</p>}
   {other?<p>{targetLabel} 正由 {otherName} 使用</p>:parentFree?<>
    <p>{targetLabel} 家长正在放行中</p>
    {parentFreeExhausted&&<p className="small">本次已用完，请找家长关闭。</p>}
   </>:hostWithoutSession?<p>正在同步 {targetLabel}</p>:<>
   {live&&mine&&(view.pending?<div className="wallet-running-panel">
    <p><strong>正在通知 {targetLabel}…</strong></p>
    <p className="small">2 分钟内没连上会自动退回时间</p>
    <button type="button" className="secondary" disabled={busy} onClick={()=>void stop()}><Square size={17}/>取消等待并退回</button>
   </div>:<div className="wallet-running-panel">
    {view.remaining_seconds!==null&&<div className="timer-number" aria-label={`${targetLabel}剩余时间`}>{formatDuration(view.remaining_seconds)}</div>}
    <p className="small">{snapshot?.session_state==="exhausted"?"本次时间已用完":hostSleeping?"主机休眠中，开机就会继续":"正在使用中"}</p>
    {childIssueHint&&<p className="small">{childIssueHint}</p>}
    {confirmation?.kind==="stop"?<div className="notice" role="group" aria-label={`确认结束${targetLabel}会话`}>
      <p>结束 {targetLabel}？没用完的时间会退回。</p>
      <div className="button-row"><button className="secondary" disabled={busy} onClick={()=>setConfirmation(null)}>取消</button><button className="primary" disabled={busy||!confirmReady} onClick={()=>void stop()}>确认结束</button></div>
    </div>:<button className="secondary" disabled={busy} onClick={()=>setConfirmation({kind:"stop",sessionId:live.id,bindingId:targetBindingId})}><Square size={17}/>结束并退回</button>}
   </div>)}
   {!live&&!targetBindingId&&!balanceGate&&<p>{selectableSwitchConsoles.length?"请选择 Switch 主机":"暂无可用 Switch 主机"}</p>}
   {!live&&targetBindingId&&childIssueHint?<p className="small">{childIssueHint}</p>:!live&&scheduleBlockMessage?<p className="small">{scheduleBlockMessage}</p>:!live&&targetBindingId&&!view.fresh&&!balanceGate?<p>{targetLabel} 离线，可排队发送</p>:null}
   </>}
   <AllowedScheduleSummary summary={switchSchedule}/>
   {autoExchangeHint&&<p className="small">{autoExchangeHint}</p>}
  </div>
  {!(live&&mine&&view.pending)&&<>
   <label className="field"><span>{live&&mine?"追加时长":"本次时长"}</span><select aria-label={`${targetLabel}${live&&mine?"追加":"选择本次"}分钟数`} disabled={busy||!options.length||blocked} value={selected||""} onChange={event=>setSelectedSeconds(Number(event.target.value)||null)}>
    {!options.length&&<option value="">暂无可用时间</option>}
    {options.map(seconds=><option key={seconds} value={seconds}>{formatDuration(seconds)}{seconds===available&&!live&&available>0?"（全部余额）":""}</option>)}
   </select></label>
   <div className="wallet-action">{!actionState.disabled&&confirmation&&confirmation.kind!=="stop"?<div className="notice" role="group" aria-label="确认发送Switch时间">
     <p>{confirmation.kind==="extend"?`追加 ${formatDuration(confirmation.seconds||0)} 到 ${targetLabel}？`:canQueueWhileHostUnavailable?`排队 ${formatDuration(confirmation.seconds||0)} 到 ${targetLabel}？`:`发送 ${formatDuration(confirmation.seconds||0)} 到 ${targetLabel}？`}</p>
     <p className="small">{confirmCharge&&confirmAmount>available?formatAutoExchangeSummary(confirmCharge):canQueueWhileHostUnavailable?"主机联网后会开始。":`确认后扣减，预计剩 ${formatDuration(Math.max(0,available-(confirmation.seconds||0)))}。`}</p>
     {!confirmReady&&<p className="small">状态已变化，请取消重选。</p>}
     <div className="button-row"><button className="secondary" disabled={busy} onClick={()=>setConfirmation(null)}>取消</button><button className="primary" disabled={busy||!confirmReady} onClick={()=>void send(confirmation.kind==="extend"?"extend":"start",confirmation.seconds||0,confirmation.sessionId,confirmation.bindingId)}>确认发送</button></div>
   </div>:<button className="primary" disabled={busy} aria-disabled={actionState.disabled} data-explainable={actionState.explainable} onClick={()=>{
     if(balanceGate){explain(balanceGate);return;}
     if(actionState.disabled){explain(actionState.explainText);return;}
     setConfirmation({kind:live?"extend":"start",seconds:selected,sessionId:live?.id,bindingId:targetBindingId});
   }}><Play size={17}/>{actionState.label}</button>}</div>
  </>}
 </article>;
}
