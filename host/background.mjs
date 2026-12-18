import {join} from 'node:path';
import {digest,check} from './storage.mjs';
import {activitySource} from '../hearth/activity/context.mjs';
import {openWorkerLedger,scheduleOpportunity,replyRhythm} from '../hearth/activity/control.mjs';
import {runOpportunity} from '../hearth/activity/worker.mjs';
import {coordinator} from '../hearth/coordinator.mjs';
import {provider} from '../adapters/responses.mjs';

const upperBound=value=>Buffer.byteLength(JSON.stringify(value))+512;
function windows(host,bg){
  const {store,cfg}=host;
  function readWindow(scope){
    check(scope.room===bg.room&&scope.profile===cfg.account&&scope.grant===bg.policy.revision);
    const rows=store.history(scope.room);
    const selected=scope.context==='recent'?rows.slice(-4):rows;
    // Never silently substitute a caption for a photograph.
    check(selected.length&&!selected.some(x=>x.image),'unsupported_window');
    const input=[{role:'developer',content:cfg.bootstrap},{role:'user',content:cfg.anchor},
      ...selected.flatMap(x=>[{role:'user',content:x.question},{role:'assistant',content:x.answer}])];
    return {input,windowVersion:digest(input),instructions:cfg.instructions,identityVersion:cfg.revision};
  }
  return activitySource({readWindow,async describeWindow(scope){
    const win=readWindow(scope);
    const permit=bg.policy.grants[scope.mode];
    const catalog=permit.read.length?await bg.catalog(scope):[];
    check(Array.isArray(catalog)&&catalog.length<=128);
    return {...scope,authorized:true,process:true,ordinary:true,catalog,
      prefixTokens:upperBound(win),instructionsSha256:digest(win.instructions),
      windowVersion:win.windowVersion,identityVersion:win.identityVersion,
      items:win.input.map(x=>({active:true,authorized:true,process:true,sha256:digest(x),version:digest(x)}))};
  },verifyEvidence:bg.verify});
}

// A single invocation, never installs a timer. Policy is plain data. Ports and secrets stay outside it.
export async function tick(host,{send}={}){
  const {cfg,store,clock}=host,bg=cfg.background,p=bg?.policy;
  const allowed=()=>p?.enabled===true&&cfg.rooms.includes(bg.room)&&cfg.authorize('background')===true;
  if(!allowed())return {status:'disabled'};
  const room=bg.room;
  check(p.revision&&p.seed&&bg.baseURL&&cfg.instructions&&cfg.anchor&&cfg.bootstrap&&
    !p.explicit&&typeof bg.presence==='function','worker_config');
  for(const job of ['idle','free'])if(p[job]){
    const grant=p.grants?.[job];
    check(grant?.process===true&&Array.isArray(grant.read)&&
      (!grant.read.length||[bg.catalog,bg.verify,bg.read].every(x=>typeof x==='function')),'worker_grant');
    check(!grant.read.includes('search')||bg.publicSearchApproved===true,'search_disabled');
  }
  const model=provider({enabled:true,allowProcess:true,baseURL:bg.baseURL,secret:bg.secret,
    model:p.model,effort:p.effort,rates:p.rates},send);
  function live(){
    const rows=store.activity(room),last=rows.at(-1),s=bg.presence();
    const events=rows.flatMap((x,i)=>{
      const event=(type,at)=>({room,session:room,active:true,type,at});
      return [...(i&&x.sent-rows[i-1].at>3600000?[event('boundary',x.sent)]:[]),
        event('user',x.sent),event('assistant_done',x.at)];
    });
    return {state:{profile:cfg.account,room,revision:digest(rows),ordinary:true,lastActivity:last?.at,
      lastActor:'assistant_reply',busy:!store.idle(),muted:s.muted,presence:s.presence,open:s.open,
      replyGaps:replyRhythm(events,room,room,clock())},policy:p};
  }
  const file=name=>join(cfg.dir,name+'.db');
  const source=windows(host,bg);
  const ledger=openWorkerLedger(file('activity'),cfg.account,host.outboxKey);
  let arb;
  try{
    arb=coordinator({file:file('leases'),dir:host.dir,idle:store.idle,clock});
    ledger.recover(clock());arb.recover();
    const last=store.activity(room).at(-1);
    if(!last)return {status:'no_history'};
    ledger.acknowledge(last.sent,clock());
    const state=live().state;
    const [draft]=ledger.pending();
    const chance=scheduleOpportunity({...state,...ledger.history()},clock(),p);
    const mode=draft?.binding.scope.mode??chance.mode;
    if(!mode)return {status:'skipped',reason:chance.reason};
    if(draft&&store.inbox(room).some(x=>x.id===draft.id)){
      const status=draft.action==='note'?'saved':'delivered';
      ledger.settleDraft(draft.id,clock(),status);
      return {status,restored:true};
    }
    const limit=bg.budgets?.[mode];
    if(!draft){
      check(limit?.day>0&&limit.month>=limit.day,'worker_budget');
      const old=ledger.limits(mode);
      if(old.day!==limit.day||old.month!==limit.month)ledger.adjust(mode,old.revision,limit.day,limit.month);
    }
    const slot=draft?'delivery:'+draft.id:chance.slot;
    const funded=()=>!!draft||ledger.report(mode,clock()).remaining>0;
    const expected={slot,mode,owner:cfg.account,room,revision:state.revision};
    const result=await arb.run([{job:mode,slot,owner:cfg.account,window:room+':'+slot,due:true,
      authorized:allowed,funded,execute:async({live:lease,signal})=>{
        if(draft){
          const {scope,version,refs}=draft.binding;
          const valid=()=>{const s=live().state;return lease()&&s.open===true&&s.muted===false&&s.presence==='available'&&
            s.revision===scope.revision&&scope.room===room&&p[mode]===true&&p[draft.action]===true&&
            p.grants[mode]?.[scope.context]===true&&scope.grant===p.revision&&scope.model===p.model&&
            refs.every(r=>p.grants[mode].read.includes(r.kind));};
          const ok=valid()&&await source.validate(scope,version,refs)&&valid()&&
            store.enqueue({id:draft.id,room,body:draft.body,kind:draft.action},scope.revision);
          const status=ok?(draft.action==='note'?'saved':'delivered'):'suppressed';
          ledger.settleDraft(draft.id,clock(),status);
          return {status};
        }
        return runOpportunity({store:ledger,live,now:clock,source,upperBound,signal,approved:lease,
          expected,read:bg.read,respond:(wire,{signal})=>model.respond(wire,signal)});
      }}]);
    return {...result,budget:ledger.report(mode,clock())};
  }finally{arb?.close();ledger.close();}
}
