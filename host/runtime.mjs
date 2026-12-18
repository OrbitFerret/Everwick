import {join,isAbsolute} from 'node:path';
import {mkdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {createHmac} from 'node:crypto';
import {provider} from '../adapters/responses.mjs';
import {photoWireBytes} from '../hearth/photo.mjs';
import {chatFence} from '../hearth/coordinator.mjs';
import {check,identifier,openStorage} from './storage.mjs';

export async function settings(path){
  check(path&&isAbsolute(path),'supply_absolute_config_path');
  return (await import(pathToFileURL(path).href)).default;
}
export function openRuntime(raw,{clock=Date.now,send}={}){
  const cfg={cache:'implicit',output:2048,totalOutput:8192,maxCalls:4,contextLimit:128000,
    imageWindow:2,imageTokens:3200,photoBytes:photoWireBytes,wireLimit:64*1024*1024,...raw};
  check(identifier(cfg.account)&&isAbsolute(cfg.dir)&&cfg.revision&&Array.isArray(cfg.rooms)&&
    cfg.rooms.length&&cfg.rooms.every(identifier)&&/^[a-f0-9]{64}$/i.test(cfg.keyHex)&&
    typeof cfg.authorize==='function','host_config');
  for(const [n,upper] of [[cfg.output,128000],[cfg.totalOutput,128000],[cfg.maxCalls,16],
    [cfg.imageWindow,6],[cfg.contextLimit,1000000],[cfg.wireLimit,128*1024*1024]])
    check(Number.isSafeInteger(n)&&n>0&&n<=upper,'host_config');
  if(cfg.enabled)check([cfg.instructions,cfg.bootstrap,cfg.anchor,cfg.effort,cfg.model].every(
    s=>typeof s==='string'&&s.trim())&&cfg.budget&&(!cfg.watermark||cfg.compressionBudget),'host_config');
  const derive=purpose=>createHmac('sha256',Buffer.from(cfg.keyHex,'hex')).update(purpose).digest();
  cfg.rates={...cfg.rates,requireWrites:cfg.cache!=='implicit'};
  const model=cfg.enabled?provider(cfg,send):null;
  mkdirSync(cfg.dir,{recursive:true,mode:0o700});
  const dir=join(cfg.dir,'fence');
  mkdirSync(dir,{recursive:true,mode:0o700});
  const store=openStorage(join(cfg.dir,'chat.db'),clock);
  try{store.bind(cfg.account,derive('profile').toString('hex'));}catch(e){store.close();throw e;}
  return {cfg,clock,store,model,dir,fence:chatFence(dir),key:derive('layers'),outboxKey:derive('outbox'),
    authorized:()=>cfg.authorize('chat')===true,close:store.close};
}
