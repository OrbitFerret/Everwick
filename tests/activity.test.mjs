import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {tick} from '../host/background.mjs';
import {coordinator} from '../hearth/coordinator.mjs';
import {scheduleOpportunity} from '../hearth/activity/control.mjs';
import {nextLimit,limitsFor} from '../hearth/activity/budget.mjs';
import {fixture,ok,call,message,rates,transport} from './fixture.mjs';

function background(){
  return {room:'a',baseURL:'http://127.0.0.1:1/v1',presence:()=>({open:true,presence:'available',muted:false}),
    budgets:{free:{day:2750000,month:20000000},idle:{day:600000,month:10000000}},
    policy:{enabled:true,revision:'v1',seed:'fixture',model:'synthetic',effort:'low',rates,
      idle:true,free:true,note:true,letter:true,grants:{free:{process:true,recent:true,read:['memory']},
        idle:{process:true,full:true,read:[]}}},
    catalog:async()=>[{kind:'memory',label:'index',handle:'record',version:'first',authorized:true,process:true}],
    verify:async(_,refs)=>refs.every(x=>x.version==='first'),
    read:async(scope,{handle,kind,version})=>({authorized:true,scope,handle,kind,version,text:'evidence'})};
}
test('free exploration, scoped read, queued letter, restart delivery and deduplication',async t=>{
  const f=fixture(t,{background:background()});
  await f.ask();f.advance(5*3600000);
  let n=0;
  const send=transport(wire=>{
    if(!n++)return ok([call('read_memory',{handle:'record'})]);
    assert.equal(wire.input.at(-1).output,'evidence');
    return ok([message(JSON.stringify({action:'letter',body:'a new letter'}))]);
  });
  const first=await tick(f.host,{send});
  assert.equal(first.result?.status,'queued',JSON.stringify(first));
  assert.equal(first.result.tools,1);assert.equal(first.budget.spent,1824);
  assert.equal(f.host.store.inbox('a').length,0);
  f.reopen();
  const delivery=await tick(f.host,{send});
  assert.equal(delivery.result?.status,'delivered',JSON.stringify(delivery));
  assert.equal(f.host.store.inbox('a')[0].body,'a new letter');
  assert.equal(f.host.store.history('a').length,1);
  assert.equal((await tick(f.host,{send})).reason,'cooldown');
  assert.equal(n,2);
});
test('idle uses actual reply gaps and accepts silence, quiet mode suppresses work',async t=>{
  const bg=background(),f=fixture(t,{background:bg});
  for(let i=0;i<3;i++){f.advance(60000);await f.ask();}
  f.advance(13*60000);
  let calls=0;
  const send=transport(w=>{calls++;assert.equal(w.max_output_tokens,2000);
    return ok([message(JSON.stringify({action:'silent',body:''}))]);});
  const normal=bg.presence;
  bg.presence=()=>({...normal(),muted:true});
  assert.equal((await tick(f.host,{send})).reason,'quiet');
  bg.presence=normal;
  const x=await tick(f.host,{send});
  assert.equal(x.job,'idle');
  assert.equal(x.result?.status,'silent',JSON.stringify(x));
  assert.equal(calls,1);assert.equal(f.host.store.inbox('a').length,0);
});
test('unknown activity bill quarantines the job, no automatic dispatch after restart',async t=>{
  const f=fixture(t,{background:background()});
  await f.ask();f.advance(20000000);
  let n=0;
  const send=transport(()=>{n++;throw Error('disconnected');});
  const r=await tick(f.host,{send});
  assert.equal(r.status,'uncertain');assert.ok(r.budget.daily>0);
  f.reopen();f.advance(20000000);
  await tick(f.host,{send});assert.equal(n,1);
});
test('worker off and unaffordable full window never fetch, no recent fallback',async t=>{
  const f=fixture(t);let n=0;const send=async()=>{n++;throw Error();};
  assert.equal((await tick(f.host,{send})).status,'disabled');
  await f.ask();f.advance(18000000);
  const bg=background();
  bg.policy.context={free:'full'};bg.policy.grants.free.full=true;bg.budgets.free.day=10;
  f.host.cfg.background=bg;
  const r=await tick(f.host,{send});assert.equal(r.result?.status,'budget');
  assert.equal(r.result.context,'full');assert.equal(n,0);
});
test('cross-process mutual exclusion and chat preemption',async t=>{
  const f=fixture(t);
  const opts={file:join(f.cfg.dir,'coord.db'),dir:f.host.dir};
  const arb=coordinator({...opts,idle:()=>true});
  let child,aborted;
  const task={job:'free',owner:'a',slot:'one',window:'one',due:true,authorized:()=>true,funded:()=>true,
    execute:async({live,signal})=>{
      child=spawnSync(process.execPath,['--input-type=module','-e',
        "import {coordinator} from './hearth/coordinator.mjs';const c=coordinator({..."+JSON.stringify(opts)+
        ",idle:()=>true});console.log((await c.run([{job:'idle',owner:'a',slot:'two',window:'two',due:true,authorized:()=>true,funded:()=>true,execute:async()=>({status:'unexpected'})}])).status);c.close()"
      ],{encoding:'utf8',timeout:5000});
      const leave=f.host.fence();
      try{aborted=!live()&&signal.aborted;}finally{leave();}
      return {status:'cancelled'};
    }};
  const r=await arb.run([task]).finally(arb.close);
  assert.equal(child.status,0,child.stderr);assert.equal(child.stdout.trim(),'skipped');
  assert.equal(aborted,true);assert.equal(r.status,'yielded');
});
test('backoff and final output reserve are independent of remaining tool quota',()=>{
  const skip=scheduleOpportunity({room:'a',revision:'r',lastActivity:1,lastContact:1,lastWake:1,
    unanswered:3,replyGaps:[],muted:false,presence:'available',busy:false,ordinary:true},50000000,{free:true,seed:'s'});
  assert.equal(skip.reason,'wait_for_reply');
  const p=limitsFor('free','synthetic',1200,12000,rates);
  assert.equal(nextLimit(p,2,7900,1,0).max_output_tokens,100);
  const final=nextLimit(p,3,8000,2,0);
  assert.equal(final.max_output_tokens,4000);assert.equal(final.localTools,0);
});
