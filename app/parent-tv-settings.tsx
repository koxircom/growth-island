"use client";
import {useCallback,useEffect,useRef,useState} from 'react';
import {createRequestId} from '@/lib/mutation';
import type {Dashboard} from '@/lib/model';
export type TvPolicy={session_duration_min:number;max_sessions_per_day:number;cooldown_min:number;max_extensions:number};
export type TvConfig={manual_block:boolean;schedules:{id:string;name:string;days:number[];start:string;end:string;enabled:boolean}[];workday:TvPolicy;weekend:TvPolicy};
export type TvSettings={device_id:string;revision:number;config:TvConfig;pending?:boolean;last_result?:{accepted:boolean;reason:string|null}};
type AccessState='open'|'blocked'|'unknown';
type FirewallMode='parent_open'|'timed_session'|'blocked'|'unknown';
type AccessAction='status'|'open'|'close';
type AccessSnapshot={
 network:AccessState;
 dlna:AccessState;
 dlnaService:AccessState;
 tvFirewall:AccessState;
 tvFirewallMode:FirewallMode;
 checkedAt:string;
};
const defaults:TvConfig={manual_block:false,schedules:[],workday:{session_duration_min:55,max_sessions_per_day:1,cooldown_min:15,max_extensions:1},weekend:{session_duration_min:55,max_sessions_per_day:2,cooldown_min:15,max_extensions:1}};
function parseAccessState(v:unknown):AccessState{
 return v==='open'||v==='blocked'?v:'unknown';
}
function parseFirewallMode(v:unknown):FirewallMode{
 return v==='parent_open'||v==='timed_session'||v==='blocked'?v:'unknown';
}
function formatNetworkState(state:AccessState){
 if(state==='open')return '已放行';
 if(state==='blocked')return '已关闭（阻断中）';
 return '状态未确认';
}
function formatDlnaServiceState(state:AccessState){
 if(state==='open')return '运行中（50001）';
 if(state==='blocked')return '已停止';
 return '状态未确认';
}
function formatFirewallState(state:AccessState,mode:FirewallMode){
 if(state==='open')return mode==='timed_session'?'已放行（定时观看中）':'已放行（家长自由放行）';
 if(state==='blocked')return '已拦截（电视不可见）';
 return '状态未确认';
}
export function ParentTvSettings({data,busy,mutate,token}:{data:Dashboard;busy:boolean;token:string;mutate:(a:string,p:Record<string,unknown>)=>Promise<any>}) {
 const saved=data.tv_settings;
 const [device,setDevice]=useState(saved?.device_id??'');
 const [config,setConfig]=useState<TvConfig>(saved?.config??defaults);
 const configHydrated=useRef(Boolean(saved?.config)),deviceHydrated=useRef(Boolean(saved?.device_id));
 useEffect(()=>{
  if(!configHydrated.current&&saved?.config){configHydrated.current=true;setConfig(saved.config);}
  if(!deviceHydrated.current&&saved?.device_id){deviceHydrated.current=true;setDevice(saved.device_id);}
 },[saved?.config,saved?.device_id]);
 const [message,setMessage]=useState('');
 const [accessBusy,setAccessBusy]=useState<AccessAction|null>(null);
 const [accessSnapshot,setAccessSnapshot]=useState<AccessSnapshot|null>(null);
 const [accessMessage,setAccessMessage]=useState('正在读取电视网络、MediaServer 与防火墙实时状态…');
 const accessSeq=useRef(0);

 const runHomeAccess=useCallback(async(action:AccessAction)=>{
  if(!token)return;
  const seq=++accessSeq.current;
  setAccessBusy(action);
  setAccessMessage(
   action==='status'?'正在实时核对路由器电视网络、MediaServer（50001）与 NAS 防火墙…'
   :action==='open'?'正在一键开启并回读核对电视网络、MediaServer（50001）与 NAS 防火墙…'
   :'正在一键关闭并回读核对电视网络、MediaServer 与 NAS 防火墙…'
  );
  try{
   const response=await fetch('/api/parent/home-access',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({parent_token:token,action})});
   if(seq!==accessSeq.current)return;
   if(!response.ok)throw new Error(response.status===401||response.status===403?'家长身份已过期，请重新解锁。':'读取失败');
   const body=await response.json().catch(()=>null);
   if(!body?.data)throw new Error();
   const network=parseAccessState(body.data.network);
   const dlna=parseAccessState(body.data.dlna);
   const dlnaService=body.data.dlna_service!==undefined?parseAccessState(body.data.dlna_service):dlna;
   const tvFirewall=body.data.tv_firewall!==undefined?parseAccessState(body.data.tv_firewall):dlna;
   const tvFirewallMode=parseFirewallMode(body.data.tv_firewall_mode);
   const checkedAt=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date());
   setAccessSnapshot({network,dlna,dlnaService,tvFirewall,tvFirewallMode,checkedAt});
   const summary=`电视网络：${formatNetworkState(network)}；DLNA 服务：${formatDlnaServiceState(dlnaService)}；电视 DLNA 放行：${formatFirewallState(tvFirewall,tvFirewallMode)}。`;
   if(dlnaService==='open'&&tvFirewall==='blocked'){
    setAccessMessage(`MediaServer 虽在运行，但 NAS 防火墙正在拦截电视访问 DLNA，电视机无法识别；点「一键开启电视网络和 DLNA」或开始孩子电视计时后即可放行。`);
   }else if(action==='status'){
    setAccessMessage(network==='unknown'||dlnaService==='unknown'||tvFirewall==='unknown'?`${summary} 部分状态未确认，请稍后刷新重试。`:summary);
   }else if(action==='open'){
    setAccessMessage(network==='open'&&dlna==='open'?'已确认开启 · 电视网络、MediaServer（50001）与电视 DLNA 放行防火墙均已开启。':`开启结果未完全确认 · ${summary}`);
   }else{
    setAccessMessage(network==='blocked'&&dlna==='blocked'&&dlnaService!=='open'&&tvFirewall!=='open'?'已确认关闭 · 电视网络、MediaServer 与电视 DLNA 防火墙均已关闭。':`关闭结果未完全确认 · ${summary}`);
   }
  }catch(e){
   if(seq!==accessSeq.current)return;
   setAccessMessage(e instanceof Error&&e.message&&e.message!=='读取失败'?e.message:'未能确认电视网络与 DLNA 状态，请稍后重试。');
  }finally{
   if(seq===accessSeq.current)setAccessBusy(null);
  }
 },[token]);

 useEffect(()=>{
  void runHomeAccess('status');
  return()=>{accessSeq.current++;};
 },[runHomeAccess]);

 async function submit(e:React.FormEvent) {e.preventDefault();setMessage('');try {if(!await mutate('tv_config_save',{config,revision:saved?.revision})) throw new Error();setMessage('设置已提交，等待电视确认。');}catch{setMessage('设置尚未保存，请检查家长身份后重试。');}}
 return <section className="panel tv-settings"><span className="eyebrow">一起约定，好好休息</span><h2>电视时间</h2><p>规定时段与已批准兑换余额同时满足，才能观看。孩子各有余额，电视共享轮数和冷却时间。</p>
 <div className="home-access home-access-card">
  <div className="home-access-status-row" aria-live="polite">
   <span className={`home-access-pill is-${accessSnapshot?.network??'unknown'}`}>电视网络（路由器）：{accessSnapshot?formatNetworkState(accessSnapshot.network):'读取中'}</span>
   <span className={`home-access-pill is-${accessSnapshot?.dlnaService??'unknown'}`}>DLNA 服务（MediaServer）：{accessSnapshot?formatDlnaServiceState(accessSnapshot.dlnaService):'读取中'}</span>
   <span className={`home-access-pill is-${accessSnapshot?.tvFirewall??'unknown'}`}>电视 DLNA 放行（NAS 防火墙）：{accessSnapshot?formatFirewallState(accessSnapshot.tvFirewall,accessSnapshot.tvFirewallMode):'读取中'}</span>
   {accessSnapshot&&<small>核对时间：{accessSnapshot.checkedAt}</small>}
  </div>
  <div className="button-row home-access-actions">
   <button type="button" className="secondary" disabled={busy||accessBusy!==null} onClick={()=>void runHomeAccess('open')}>{accessBusy==='open'?'正在开启…':'一键开启电视网络和 DLNA'}</button>
   <button type="button" className="secondary home-access-close-btn" disabled={busy||accessBusy!==null} onClick={()=>void runHomeAccess('close')}>{accessBusy==='close'?'正在关闭…':'一键关闭电视网络和 DLNA'}</button>
   <button type="button" className="secondary" disabled={busy||accessBusy!==null} onClick={()=>void runHomeAccess('status')}>{accessBusy==='status'?'读取中…':'刷新状态'}</button>
  </div>
  <p role="status">{accessMessage}</p>
 </div>
 <details><summary>电视奖励时间账本设置</summary><p>这里只设置奖励时间的账本分类，无需在小岛绑定实体电视。</p><label>奖励时间分类<select value={device} onChange={e=>setDevice(e.target.value)}><option value="">请选择账本分类</option>{data.devices?.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label><button className="secondary" disabled={busy||!device} onClick={()=>mutate('tv_bind',{device_id:device})}>保存账本分类</button></details>
 {saved && !saved.config && <p role="status">正在读取电视现有设置，请稍候再修改。</p>}{saved?.last_result?.accepted===false&&<p role="alert">电视未接受上次设置，请核对已读取的当前设置后重新保存。</p>}<form onSubmit={submit}><label><input type="checkbox" checked={config.manual_block} onChange={e=>setConfig({...config,manual_block:e.target.checked})}/>暂停观看</label>
 <div className="tv-policy-grid">{(['workday','weekend'] as const).map(kind=><fieldset key={kind}><legend>{kind==='workday'?'工作日':'周末'}</legend>{([['session_duration_min','每轮最多（分钟）',1,1440],['max_sessions_per_day','每天最多（轮）',0,100],['cooldown_min','两轮间休息（分钟）',1,1440],['max_extensions','每轮最多追加（次）',0,100]] as const).map(([key,label,min,max])=><label key={key}>{label}<input type="number" required min={min} max={max} value={config[kind][key]} onChange={e=>setConfig({...config,[kind]:{...config[kind],[key]:Number(e.target.value)}})}/></label>)}</fieldset>)}</div>
 <h3>允许观看的时段</h3><p>没有启用的时段时保持锁定。缩短时段会立即重新评估当前观看。</p>
 {config.schedules.map((s,i)=><fieldset key={s.id}><legend>时段 {i+1}</legend><label><input type="checkbox" checked={s.enabled} onChange={e=>setConfig({...config,schedules:config.schedules.map((x,j)=>i===j?{...x,enabled:e.target.checked}:x)})}/>启用</label><div className="button-row"><button type="button" className="secondary" onClick={()=>setConfig({...config,schedules:config.schedules.map((x,j)=>i===j?{...x,days:[1,2,3,4,5,6,7]}:x)})}>全选星期</button><button type="button" className="secondary" onClick={()=>setConfig({...config,schedules:config.schedules.map((x,j)=>i===j?{...x,days:[]}:x)})}>清除星期</button></div><div className="tv-days">{['一','二','三','四','五','六','日'].map((d,k)=><label key={d}><input type="checkbox" checked={s.days.includes(k+1)} onChange={e=>setConfig({...config,schedules:config.schedules.map((x,j)=>i===j?{...x,days:e.target.checked?[...x.days,k+1]:x.days.filter(v=>v!==k+1)}:x)})}/>周{d}</label>)}</div>{(['start','end'] as const).map(key=><label key={key}>{key==='start'?'开始':'结束'}<input type="time" required value={s[key]} onChange={e=>setConfig({...config,schedules:config.schedules.map((x,j)=>i===j?{...x,[key]:e.target.value}:x)})}/></label>)}<button type="button" className="secondary" onClick={()=>setConfig({...config,schedules:config.schedules.filter((_,j)=>j!==i)})}>移除时段</button></fieldset>)}
 <button type="button" className="secondary" disabled={config.schedules.length>=50} onClick={()=>setConfig({...config,schedules:[...config.schedules,{id:createRequestId(),name:'观看时间',days:[1,2,3,4,5],start:'18:00',end:'20:00',enabled:false}]})}>添加时段</button><p>兑换只增加余额，不会自动延长观看。只有电视确认追加成功才计入次数。</p><button className="primary" disabled={busy||!saved?.device_id||!saved.config||saved.pending} type="submit">保存电视约定</button><p role="status">{message}</p></form></section>;
}
