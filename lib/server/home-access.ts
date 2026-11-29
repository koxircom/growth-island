import {request} from 'node:http';

export type HomeAccessAction = 'status' | 'open' | 'close' | 'parent-open' | 'parent-close';
export type HomeAccessState = 'open' | 'blocked' | 'unknown';
export type TvFirewallMode = 'parent_open' | 'timed_session' | 'blocked' | 'unknown';
export type HomeAccessResult = {
 network: HomeAccessState;
 dlna: HomeAccessState;
 dlna_service?: HomeAccessState;
 tv_firewall?: HomeAccessState;
 tv_firewall_mode?: TvFirewallMode;
};
const unavailable: HomeAccessResult = {network:'unknown',dlna:'unknown'};
const VALID_ACTIONS = new Set<HomeAccessAction>(['status', 'open', 'close', 'parent-open', 'parent-close']);

function parseState(value: unknown): HomeAccessState {
 return value === 'open' || value === 'blocked' ? value : 'unknown';
}

function parseMode(value: unknown): TvFirewallMode {
 return value === 'parent_open' || value === 'timed_session' || value === 'blocked' ? value : 'unknown';
}

/** The path is deployment configuration, never input from the browser. */
export async function controlHomeAccess(action: HomeAccessAction = 'status', socketPath = process.env.HOME_ACCESS_SOCKET): Promise<HomeAccessResult> {
 if (!socketPath || !socketPath.startsWith('/')) return unavailable;
 if (!VALID_ACTIONS.has(action)) return unavailable;
 return new Promise(resolve => {
  let settled=false;
  const finish=(value:HomeAccessResult)=>{if(!settled){settled=true;resolve(value);}};
  const req=request({socketPath,path:`/${action}`,method:'POST',headers:{'content-type':'application/json'},timeout:45000},res=>{
   const chunks:Buffer[]=[];let bytes=0;
   res.on('data',(chunk:Buffer)=>{bytes+=chunk.length;if(bytes>4096){req.destroy();finish(unavailable);}else chunks.push(chunk);});
   res.on('end',()=>{try{
    if(res.statusCode!==200) return finish(unavailable);
    const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const out:HomeAccessResult={network:parseState(value?.network),dlna:parseState(value?.dlna)};
    if(value?.dlna_service!==undefined) out.dlna_service=parseState(value.dlna_service);
    if(value?.tv_firewall!==undefined) out.tv_firewall=parseState(value.tv_firewall);
    if(value?.tv_firewall_mode!==undefined) out.tv_firewall_mode=parseMode(value.tv_firewall_mode);
    finish(out);
   }catch{finish(unavailable);}});
   res.on('error',()=>finish(unavailable));
  });
  req.on('timeout',()=>{req.destroy();finish(unavailable);});
  req.on('error',()=>finish(unavailable));
  req.end('{}');
 });
}

export async function openHomeAccess(socketPath = process.env.HOME_ACCESS_SOCKET): Promise<HomeAccessResult> {
 return controlHomeAccess('open', socketPath);
}
