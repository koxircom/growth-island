"use client";
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import type {Dashboard,DeviceSchedule} from '@/lib/model';
import {formatTimezoneLabel} from '@/lib/model';
import {deviceScheduleReason} from '@/lib/device-schedule';
import {createRequestId} from '@/lib/mutation';
import {switchOperationResultDiagnosis, switchSessionStateLabel, switchSnapshotNotice} from '@/lib/switch-status';

 type nativeDiagFields = {
  native_temporary_override?:boolean;
  native_enabled?:boolean;
  native_restricted?:boolean;
  native_read_result?:number;
 };
type SwitchSnapshot={
 v?:string;
 console_id?:string;
 session_state?:string;
 session_id?:string|null;
 remaining_seconds?:number;
 granted_seconds?:number;
 clock_trusted?:boolean|string;
 native_verified?:boolean|string;
 native_read_result?:number;
 native_temporary_override?:boolean;
 reason?:string;
 source_enabled?:boolean|string;
 read_only?:boolean|string;
 growth_allocation?:{state?:string;remaining_seconds?:number;granted_seconds?:number};
 growth_native_timer?:{read_result?:number;sample_valid?:boolean;temporary_override?:boolean};
};
type SwitchSessionInfo={
 id:string;
 child_id:string|null;
 device_id:string;
 binding_id:string;
 parent_free?:boolean;
 state:'pending'|'active'|'ended';
 granted_seconds:number;
 consumed_seconds:number;
 remote?:SwitchSnapshot|null;
 pending?:boolean;
 pending_unsent?:boolean;
 pending_faulted?:boolean;
 pending_action?:string|null;
 last_result?:{phase?:string;reason?:string;session_state?:string;remaining_seconds?:number;cancelled_by?:string}|null;
 created_at?:string;
};
type SwitchStatus={checked_at?:string|null;snapshot?:SwitchSnapshot|null};
type Console={
 binding_id:string;
 device_id:string;
 console_id?:string;
 label:string;
 enabled:boolean;
 online:boolean;
 status?:SwitchStatus|null;
 active_session?:SwitchSessionInfo|null;
 latest_session?:SwitchSessionInfo|null;
};
type Redemption={id:string;child_id:string;device_id:string;reward_name:string;cost:number;duration_seconds:number;status:string;created_at:string;reviewed_at:string|null;credited_seconds:number|null};
type Usage={id:string;child_id:string;device_id:string;started_at:string;ended_at:string|null;reserved_seconds:number;actual_seconds:number;status:string};
type StatusResponse={
 read_at:string;
 devices:{id:string;name:string;active:boolean}[];
 children:{id:string;nickname:string}[];
 balances:{child_id:string;device_id:string;seconds:number}[];
 consoles?:Console[];
 redemptions:Redemption[];
 usage:Usage[];
};

const PARENT_PRESETS = [
 {seconds: 300, label: '5 分钟（测试）'},
 {seconds: 1800, label: '30 分钟'},
 {seconds: 3600, label: '1 小时'},
 {seconds: 10800, label: '3 小时'},
] as const;

const DAY_LABELS = ['一','二','三','四','五','六','日'] as const;

function minutes(seconds:number){return `${Math.round(seconds/60)} 分钟`;}
function formatClock(seconds:number){
 const clamped=Math.max(0,Math.floor(seconds));
 const h=Math.floor(clamped/3600);
 const m=Math.floor((clamped%3600)/60);
 const s=clamped%60;
 if(h>0)return `${h} 小时 ${m} 分钟`;
 if(m>0&&s===0)return `${m} 分钟`;
 return `${m} 分 ${s.toString().padStart(2,'0')} 秒`;
}
function redemptionDiagnosis(r:Redemption){
 if(r.status!=='approved') return {label:'待确认',detail:'尚未通过，未入账。',attention:false};
 if((r.credited_seconds??0)<=0) return {label:'入账异常',detail:'需核查设备时间账本。',attention:true};
 return {label:'已入账',detail:'孩子可在「奖励时间」发送到主机。',attention:false};
}
function friendlyControlError(code:string|undefined, fallback:string){
 switch(code){
  case 'parent_required': return '家长身份已过期，请重新解锁。';
  case 'switch_busy': return '该主机当前已有进行中或排队中的会话，如需重新开启请先一键关闭。';
  case 'switch_not_active': return '当前没有可关闭或可追加的进行中会话。';
  case 'switch_operation_pending': return '上一条指令已发出并正在等待主机回执，请稍等几秒刷新后再试。';
  case 'switch_native_unverified': return '主机当前在线但家长控制底层计时未就绪（请先在 Switch 上亮屏或重启一次），本次未排队。';
  case 'switch_not_ready': return '主机状态异常或时间未同步，暂不能发送指令。';
  case 'invalid_switch_binding': return '该 Switch 主机未启用或绑定无效。';
  case 'device_inactive': return 'Switch 设备分类已停用，请先在设备设置中启用。';
  case 'invalid_device_duration': return '单次会话累计最长 3 小时，请选择更短的追加时长。';
  default: return fallback;
 }
}
function deriveRemainingText(selected:Console|undefined){
 const session=selected?.active_session;
 const remoteRem=session?.remote?.remaining_seconds;
 if(typeof remoteRem==='number'&&Number.isFinite(remoteRem))return `${formatClock(remoteRem)}（会话回执）`;
 const allocRem=selected?.status?.snapshot?.growth_allocation?.remaining_seconds;
 if(typeof allocRem==='number'&&Number.isFinite(allocRem))return `${formatClock(allocRem)}（主机实时上报）`;
 const snapRem=selected?.status?.snapshot?.remaining_seconds;
 if(typeof snapRem==='number'&&Number.isFinite(snapRem))return `${formatClock(snapRem)}（主机上报）`;
 return '未知';
}
function cloneSchedules(items:DeviceSchedule[]|undefined):DeviceSchedule[]{
 if(!Array.isArray(items))return [];
 return items.map(s=>({
  days:Array.isArray(s.days)?[...s.days]:[1,2,3,4,5,6,7],
  start:typeof s.start==='string'&&s.start?s.start:'18:00',
  end:typeof s.end==='string'&&s.end?s.end:'20:00',
  enabled:Boolean(s.enabled),
 }));
}

export function ParentSwitchStatus({token,timezone,dashboard,busy,mutate,refreshDashboard}:{
 token:string;
 timezone:string;
 dashboard:Dashboard;
 busy?:boolean;
 mutate?:(action:string,payload:Record<string,unknown>)=>Promise<any>;
 refreshDashboard?:()=>Promise<void>|void;
}) {
 const fallbackConsoles=useMemo(()=>((dashboard as Dashboard&{switch_consoles?:Console[]}).switch_consoles??[]),[dashboard]);
 const [binding,setBinding]=useState('');
 const [data,setData]=useState<StatusResponse|null>(null);
 const [loading,setLoading]=useState(false);
 const [acting,setActing]=useState<'open'|'extend'|'close'|null>(null);
 const [selectedSeconds,setSelectedSeconds]=useState<number>(300);
 const [controlMessage,setControlMessage]=useState('');
 const [error,setError]=useState('');
 const sequence=useRef(0);

 const consoles=data?.consoles?.length?data.consoles:fallbackConsoles;
 useEffect(()=>{
  if(binding && consoles.some(c=>c.binding_id===binding))return;
  const preferred=consoles.find(c=>c.enabled)||consoles[0];
  if(preferred)setBinding(preferred.binding_id);
 },[binding,consoles]);

 const selected=consoles.find(c=>c.binding_id===binding);
 const device=selected?.device_id??'';
 const activeSession=selected?.active_session??null;
 const latestSession=selected?.latest_session??null;
 const pendingNow=Boolean(activeSession?.pending);
 const isParentActive=Boolean(activeSession&&activeSession.state==='active'&&activeSession.parent_free);
 const isChildActive=Boolean(activeSession&&!activeSession.parent_free);
 const maxParentAddSeconds=isParentActive?Math.max(0,10800-Number(activeSession?.granted_seconds||0)):10800;
 const canOpenParent=Boolean(selected?.enabled&&!activeSession);
 const canExtendParent=Boolean(selected?.enabled&&isParentActive&&!pendingNow&&maxParentAddSeconds>=60);

 useEffect(()=>{
  if(isParentActive&&selectedSeconds>maxParentAddSeconds){
   const fitting=[...PARENT_PRESETS].reverse().find(p=>p.seconds<=maxParentAddSeconds);
   if(fitting)setSelectedSeconds(fitting.seconds);
  }
 },[isParentActive,maxParentAddSeconds,selectedSeconds]);

 const switchDeviceId=device||dashboard.switch_settings?.device_id||consoles[0]?.device_id||'';
 const switchDevice=useMemo(
  ()=>(dashboard.devices||[]).find(d=>d.id===switchDeviceId)||null,
  [dashboard.devices,switchDeviceId],
 );
 const switchDeviceKey=`${switchDevice?.id||''}:${Boolean(switchDevice?.schedule_enabled)}:${JSON.stringify(switchDevice?.schedules||[])}`;
 const [scheduleEnabled,setScheduleEnabled]=useState<boolean>(Boolean(switchDevice?.schedule_enabled));
 const [schedules,setSchedules]=useState<DeviceSchedule[]>(()=>cloneSchedules(switchDevice?.schedules));
 const [scheduleDirty,setScheduleDirty]=useState(false);
 const [scheduleSaving,setScheduleSaving]=useState(false);
 const [scheduleMessage,setScheduleMessage]=useState('');
 const [scheduleError,setScheduleError]=useState('');
 const [mountedNow,setMountedNow]=useState<number|null>(null);
 const lastSyncedKeyRef=useRef(switchDeviceKey);

 useEffect(()=>{
  setMountedNow(Date.now());
  const timer=setInterval(()=>setMountedNow(Date.now()),30000);
  return()=>clearInterval(timer);
 },[]);

 useEffect(()=>{
  if(!scheduleDirty&&lastSyncedKeyRef.current!==switchDeviceKey){
   lastSyncedKeyRef.current=switchDeviceKey;
   setScheduleEnabled(Boolean(switchDevice?.schedule_enabled));
   setSchedules(cloneSchedules(switchDevice?.schedules));
  }
 },[switchDeviceKey,scheduleDirty,switchDevice?.schedule_enabled,switchDevice?.schedules]);

 const refresh=useCallback(async(silent=false)=>{
  const id=++sequence.current;
  if(!silent){setLoading(true);setError('');}
  try {
   const response=await fetch('/api/parent/switch-status',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({parent_token:token})});
   if(!response.ok) throw new Error(response.status===401||response.status===403?'家长身份已过期，请重新解锁。':'记录读取失败，请稍后重试；没有向 Switch 发送指令。');
   const result=await response.json().catch(()=>null);
   if(!result?.data) throw new Error('记录读取失败，请稍后重试；没有向 Switch 发送指令。');
   if(sequence.current===id) setData(result.data);
  } catch(e) { if(sequence.current===id&&!silent) setError(e instanceof Error?e.message:'记录读取失败'); }
  finally {if(sequence.current===id&&!silent)setLoading(false);}
 },[token]);

 useEffect(()=>{void refresh(false);return()=>{sequence.current++;};},[refresh]);

 useEffect(()=>{
  if(!pendingNow)return;
  const timer=setInterval(()=>{void refresh(true);},1500);
  return()=>clearInterval(timer);
 },[pendingNow,refresh]);

 const sendControl=async(action:'open'|'extend'|'close')=>{
  if(!selected||acting)return;
  setActing(action);
  setError('');
  setControlMessage(
    action==='open'?'正在开启…'
    :action==='extend'?'正在追加…'
    :'正在关闭…'
   );
   try{
    const payload:Record<string,unknown>={
     parent_token:token,
     binding_id:selected.binding_id,
     action,
     request_id:createRequestId(),
    };
    if(action==='open'||action==='extend')payload.seconds=selectedSeconds;
    const response=await fetch('/api/parent/switch-control',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    const result=await response.json().catch(()=>null);
    if(!response.ok||!result?.data){
     const fallback=action==='open'?'未能开启 Switch，请稍后重试。':action==='extend'?'未能追加 Switch 时间，请稍后重试。':'未能关闭 Switch，请稍后重试。';
     const msg=friendlyControlError(result?.error, fallback);
     setError(msg);
     setControlMessage('');
     return;
    }
    setData(result.data);
    if(refreshDashboard)void refreshDashboard();
    const updated=(result.data.consoles as Console[]|undefined)?.find(c=>c.binding_id===selected.binding_id);
    if(action==='open'){
     setControlMessage(updated?.online?'已发送放行指令，等待主机确认…':'主机离线，已排队（免扣星），联网后生效。');
    }else if(action==='extend'){
     setControlMessage(updated?.online?'已发送追加指令，等待主机确认…':'主机离线，追加指令已排队。');
    }else{
     setControlMessage(updated?.active_session?'已提交停止指令，等待主机确认…':'已关闭当前会话。');
    }
  }catch{
   setError(action==='open'?'开启指令发送失败，请稍后重试。':action==='extend'?'追加指令发送失败，请稍后重试。':'关闭指令发送失败，请稍后重试。');
   setControlMessage('');
  }finally{
   setActing(null);
  }
 };

 const updateRule=(index:number,patch:Partial<DeviceSchedule>)=>{
  setScheduleDirty(true);
  setScheduleMessage('');
  setScheduleError('');
  setSchedules(items=>items.map((item,i)=>i===index?{...item,...patch}:item));
 };

 const addScheduleSlot=()=>{
  setScheduleDirty(true);
  setScheduleMessage('');
  setScheduleError('');
  setSchedules(items=>[...items,{days:[1,2,3,4,5,6,7],start:'18:00',end:'20:00',enabled:true}]);
 };

 const removeScheduleSlot=(index:number)=>{
  setScheduleDirty(true);
  setScheduleMessage('');
  setScheduleError('');
  setSchedules(items=>items.filter((_,i)=>i!==index));
 };

 const saveSchedule=async(e:React.FormEvent)=>{
  e.preventDefault();
  setScheduleMessage('');
  setScheduleError('');
  if(!switchDevice){setScheduleError('未找到可配置的 Switch 设备记录，请刷新页面后重试。');return;}
  if(!mutate){setScheduleError('当前页面暂不支持直接保存，请刷新后再试。');return;}
  const normalized:DeviceSchedule[]=[];
  for(let i=0;i<schedules.length;i++){
   const s=schedules[i];
   const days=Array.from(new Set(s.days.filter(d=>Number.isInteger(d)&&d>=1&&d<=7))).sort((a,b)=>a-b);
   if(!days.length){
    setScheduleError(`时段 ${i+1} 请至少选择一个星期。`);
    return;
   }
   if(!s.start||!s.end||s.start===s.end){
    setScheduleError(`时段 ${i+1} 的开始时间和结束时间不能相同。`);
    return;
   }
   normalized.push({days,start:s.start,end:s.end,enabled:Boolean(s.enabled)});
  }
  setScheduleSaving(true);
  try{
   const result=await mutate('device_save',{
    id:switchDevice.id,
    name:switchDevice.name,
    active:switchDevice.active!==false,
    cooldown_seconds:switchDevice.cooldown_seconds??900,
    max_extensions:switchDevice.max_extensions??1,
    schedule_enabled:scheduleEnabled,
    schedules:normalized,
   });
   if(!result){
    setScheduleError('未能保存 Switch 时段设置，请检查家长解锁状态或网络后重试。');
    return;
   }
   setScheduleDirty(false);
   setScheduleMessage('Switch 允许玩游戏时段设置已保存。');
  }catch{
   setScheduleError('未能保存 Switch 时段设置，请稍后重试。');
  }finally{
   setScheduleSaving(false);
  }
 };

 const scheduleStatusText=useMemo(()=>{
  if(!scheduleEnabled)return '未开启时段限制（全天可玩）';
  if(mountedNow===null)return '正在判断当前时段…';
  return deviceScheduleReason({schedule_enabled:true,schedules},timezone,mountedNow)===''
   ?'当前处于允许时段内'
   :'当前不在允许时段内';
 },[scheduleEnabled,schedules,timezone,mountedNow]);
 const scheduleStatusOpen=scheduleEnabled&&mountedNow!==null&&deviceScheduleReason({schedule_enabled:true,schedules},timezone,mountedNow)==='';

 const date=(value:string)=>new Intl.DateTimeFormat('zh-CN',{timeZone:timezone,dateStyle:'short',timeStyle:'medium'}).format(new Date(value));
 const childList=data?.children??dashboard.children??[];
 const name=(id:string|null)=>id?(childList.find(c=>c.id===id)?.nickname??'孩子'):'家长免扣星游玩';
 const fallbackSessionFor=(bindingId:string):SwitchSessionInfo|null=>{
  const match=(dashboard.switch_sessions||[]).find(s=>(s as {binding_id?:string}).binding_id===bindingId&&s.state!=='ended');
  if(!match)return null;
  return {
   id:match.id,child_id:match.child_id,device_id:match.device_id,binding_id:bindingId,
   parent_free:Boolean((match as {parent_free?:boolean}).parent_free),
   state:match.state as 'pending'|'active'|'ended',
   granted_seconds:Number(match.granted_seconds||0),
   consumed_seconds:Number(match.consumed_seconds||0),
   remote:(match.remote as SwitchSnapshot|null|undefined)??null,pending:Boolean(match.pending),
  };
 };
 const orders=data?.redemptions.filter(r=>r.device_id===device)??[];
 const usage=data?.usage.filter(u=>u.device_id===device)??[];
 const snap=selected?.status?.snapshot;
 const nativeErr=snap?.growth_native_timer?.read_result ?? snap?.native_read_result;
 const snapNotice=switchSnapshotNotice({
  online:selected?.online,
  sessionState:snap?.session_state,
  reason:snap?.reason,
  nativeVerified:snap?.native_verified,
  nativeError:nativeErr,
  temporaryOverride:snap?.native_temporary_override ?? snap?.growth_native_timer?.temporary_override,
  hasActiveSession:Boolean(activeSession),
  includeOfflineWarning:true,
 });
 const activeResultNote=activeSession?switchOperationResultDiagnosis(activeSession.last_result):null;
 const latestResultNote=!activeSession?switchOperationResultDiagnosis(latestSession?.last_result):null;
 const canClose=Boolean(activeSession);

 return <section className="panel switch-status-panel" aria-label="Switch 状态与操作记录">
  <div className="panel-heading"><div><span className="eyebrow">家长控制</span><h2>Switch 状态与快捷开关</h2></div><button className="secondary" disabled={loading||acting!==null} onClick={()=>void refresh(false)}>{loading?'读取中…':'刷新'}</button></div>
  <div className="parent-switch-console-tabs" role="group" aria-label="选择 Switch 主机">
   {!consoles.length&&<span className="small">暂无绑定主机</span>}
   {consoles.map(c=>{
    const activeTab=c.binding_id===binding;
    const sess=c.active_session??fallbackSessionFor(c.binding_id);
    const smallText=!c.enabled?'已停用':sess?`${c.online?'在线':'离线'} · ${sess.parent_free?'免扣星中':`${name(sess.child_id)}中`}`:c.online?'在线 · 待机':'离线 · 待机';
    return <button key={c.binding_id} type="button" className={`parent-switch-console-tab${activeTab?' is-active':''}`} aria-pressed={activeTab} onClick={()=>{setBinding(c.binding_id);setControlMessage('');setError('');}}>
     <strong>{c.label}</strong>
     <small>{smallText}</small>
    </button>;
   })}
  </div>

  {selected && <div className="switch-parent-control-card">
   <div className="switch-telemetry-grid">
    <div className={`switch-state-chip ${selected.online?'is-open':'is-offline'}`}>{selected.label} · {selected.online?'在线':'离线'}</div>
    <div className={`switch-state-chip ${activeSession?.state==='active'?'is-open':activeSession?.state==='pending'?'is-pending':'is-idle'}`}>
     {activeSession?(activeSession.parent_free?'家长免扣星放行':`${name(activeSession.child_id)} 游玩中`)+(activeSession.pending?'（待回执）':''):'待机'}
    </div>
   </div>
   <div className="notice">
    <p>主机状态：{switchSessionStateLabel(snap?.session_state)}{snapNotice}</p>
    <p>剩余时间：{deriveRemainingText(selected)} · 上报于 {selected?.status?.checked_at?date(selected.status.checked_at):'未知'}</p>
    {activeResultNote && <p className="small">{activeResultNote}</p>}
    <p className="small">免扣星放行，不扣孩子星星与钱包；单次累计上限 3 小时。</p>
   </div>
   <div className="switch-control-presets" role="group" aria-label="免扣星放行或追加时长">
    {PARENT_PRESETS.map(p=>{
     const disabledPreset=acting!==null||pendingNow||isChildActive||(!canOpenParent&&!canExtendParent)||p.seconds>maxParentAddSeconds;
     return <button key={p.seconds} type="button" className={`switch-preset-btn ${selectedSeconds===p.seconds?'is-active':''}`} disabled={disabledPreset} onClick={()=>setSelectedSeconds(p.seconds)}>{p.label}</button>;
    })}
   </div>
   <div className="button-row switch-control-actions">
    {isParentActive
     ?<button type="button" className="primary" disabled={acting!==null||!canExtendParent||selectedSeconds>maxParentAddSeconds} onClick={()=>void sendControl('extend')}>{acting==='extend'?'正在追加…':pendingNow?'等待主机回执…':maxParentAddSeconds<60?'已达 3 小时上限':`一键追加 Switch（+${minutes(selectedSeconds)}）`}</button>
     :<button type="button" className="primary" disabled={acting!==null||!canOpenParent} onClick={()=>void sendControl('open')}>{acting==='open'?'正在开启…':pendingNow?'等待主机回执…':isChildActive?'孩子游玩中（需先关闭）':`一键开启 Switch（${minutes(selectedSeconds)}）`}</button>}
    <button type="button" className="secondary home-access-close-btn" disabled={acting!==null||!selected.enabled||!canClose} onClick={()=>void sendControl('close')}>{acting==='close'?'正在关闭…':activeSession?.pending_faulted?'关闭异常会话并退回':activeSession?.pending_unsent?'取消排队':'一键关闭 Switch'}</button>
   </div>
   {latestResultNote && <p className="small">最近动作：{latestResultNote}</p>}
  </div>}

  {controlMessage&&<p role="status">{controlMessage}</p>}
  {error&&<p role="alert">{error}</p>}

  <div className="switch-schedule-card">
   <div className="switch-schedule-header">
    <div>
     <h3>允许玩 Switch 的时段</h3>
     <p className="small">按家庭时区（{formatTimezoneLabel(timezone)}）限制孩子时段，上方家长开关不受限。</p>
    </div>
    <span className={`switch-state-chip ${!scheduleEnabled?'is-idle':scheduleStatusOpen?'is-open':'is-pending'}`}>{scheduleStatusText}</span>
   </div>
   <form className="switch-schedule-form" onSubmit={e=>void saveSchedule(e)}>
    <label className="checkbox switch-schedule-toggle">
     <input type="checkbox" checked={scheduleEnabled} onChange={e=>{setScheduleDirty(true);setScheduleMessage('');setScheduleError('');setScheduleEnabled(e.target.checked);}}/>
     启用允许玩 Switch 的时段限制
    </label>
    {scheduleEnabled?<>
     <p className="small">无启用时段时孩子不可开启；跨午夜按开始当天计算。</p>
     {schedules.map((s,i)=><fieldset key={i} className="switch-schedule-fieldset">
      <legend>时段 {i+1}</legend>
      <label className="checkbox"><input type="checkbox" checked={s.enabled} onChange={e=>updateRule(i,{enabled:e.target.checked})}/>启用</label>
      <div className="button-row">
       <button type="button" className="secondary" onClick={()=>updateRule(i,{days:[1,2,3,4,5,6,7]})}>全选星期</button>
       <button type="button" className="secondary" onClick={()=>updateRule(i,{days:[]})}>清除星期</button>
      </div>
      <div className="tv-days">
       {DAY_LABELS.map((d,k)=><label key={d}><input type="checkbox" checked={s.days.includes(k+1)} onChange={e=>updateRule(i,{days:e.target.checked?[...s.days,k+1]:s.days.filter(v=>v!==k+1)})}/>周{d}</label>)}
      </div>
      <div className="switch-schedule-time-row">
       <label>开始<input type="time" required value={s.start} onChange={e=>updateRule(i,{start:e.target.value})}/></label>
       <label>结束<input type="time" required value={s.end} onChange={e=>updateRule(i,{end:e.target.value})}/></label>
      </div>
      <button type="button" className="secondary" onClick={()=>removeScheduleSlot(i)}>移除时段</button>
     </fieldset>)}
     <div className="button-row switch-schedule-actions">
      <button type="button" className="secondary" disabled={schedules.length>=20||scheduleSaving} onClick={addScheduleSlot}>添加时段</button>
      <button type="submit" className="primary" disabled={Boolean(busy)||scheduleSaving||!switchDevice||!mutate}>{scheduleSaving?'保存中…':'保存 Switch 时段设置'}</button>
     </div>
    </>:<>
     {schedules.length>0&&<p className="small">已保留 {schedules.length} 条时段规则，勾选上方开关保存即可恢复。</p>}
     <div className="button-row switch-schedule-actions">
      <button type="submit" className="primary" disabled={Boolean(busy)||scheduleSaving||!switchDevice||!mutate}>{scheduleSaving?'保存中…':'保存 Switch 时段设置'}</button>
     </div>
    </>}
    {scheduleMessage&&<p role="status">{scheduleMessage}</p>}
    {scheduleError&&<p role="alert" className="error">{scheduleError}</p>}
   </form>
  </div>

  {data&&<>
   <p className="small">读取于 {date(data.read_at)} · 双主机共享时间账本</p>
   {!device?<p>请选择设备后再查看记录。</p>:<>
    <h3>孩子共享时间钱包</h3>{data.children.map(c=><p key={c.id}>{c.nickname}：{minutes(data.balances.find(b=>b.device_id===device&&b.child_id===c.id)?.seconds??0)}</p>)}
    {orders.filter(r=>redemptionDiagnosis(r).attention).length>0&&<p role="status">有 {orders.filter(r=>redemptionDiagnosis(r).attention).length} 条兑换异常，请展开下方记录核查。</p>}
    <details className="wallet-help">
     <summary>兑换记录（{orders.length}）{orders.length?` · 最近：${name(orders[0].child_id)} ${orders[0].reward_name}`:''}</summary>
     {!orders.length?<p>暂无兑换记录。</p>:orders.map(r=>{const d=redemptionDiagnosis(r);return <article className="notice" key={r.id}><strong>{name(r.child_id)} · {r.reward_name} · {minutes(r.duration_seconds)} · {r.cost} 星星</strong><p>{date(r.created_at)} · {d.label}（{d.detail}）</p><small style={{overflowWrap:"anywhere"}}>编号：{r.id}{r.reviewed_at?' · 确认：'+date(r.reviewed_at):''}</small></article>;})}
    </details>
    <details className="wallet-help">
     <summary>网页计时记录（{usage.length}）</summary>
     {usage.length===0?<p>暂无使用记录。</p>:usage.map(u=><article className="notice" key={u.id}><strong>{name(u.child_id)} · {u.status==='running'?'计时中':u.status==='stopped'?'提前结束':'已结束'}</strong><p>{date(u.started_at)} · 预留 {minutes(u.reserved_seconds)} · 已结算 {minutes(u.actual_seconds)}</p><small style={{overflowWrap:"anywhere"}}>编号：{u.id}</small></article>)}
    </details>
   </>}
  </>}
 </section>;
}
