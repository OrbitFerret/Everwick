import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {api} from '../host/api.mjs';
import {prepareCompaction} from '../hearth/compaction.mjs';
import {charge} from '../hearth/pricing.mjs';
import {fixture,ok,call,message,rates,usage} from './fixture.mjs';
import {records} from '../adapters/records.mjs';
import {queryPlan,retrieve} from '../memory/index.mjs';

async function bind(t,server){
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  return 'http://127.0.0.1:'+server.address().port;
}
test('loopback API through Responses HTTP, replay and owner guard',async t=>{
  const wires=[];
  const baseURL=await bind(t,createServer(async(req,res)=>{
    const parts=[];for await(const part of req)parts.push(part);
    wires.push([req.url,JSON.parse(Buffer.concat(parts))]);
    res.end(JSON.stringify(ok()));
  }));
  const f=fixture(t,{baseURL:baseURL+'/v1'});
  const {provider}=await import('../adapters/responses.mjs');
  f.host.model=provider(f.host.cfg);
  const url=await bind(t,api(f.host));
  const headers={Authorization:'Bearer '+f.cfg.token,'Content-Type':'application/json'};
  assert.equal((await fetch(url+'/health')).status,403);
  const post=(path,body)=>fetch(url+path,{method:'POST',headers,body:JSON.stringify(body)});
  const b={id:'first_request',room:'a',question:'Hello'};
  const first=await (await post('/chat',b)).json();
  assert.equal(first.answer,'accepted');
  assert.equal(first.usage[0].paid,912);
  assert.equal(first.usage[0].usage.reasoningTokens,9);
  assert.deepEqual(await (await post('/chat',b)).json(),first);
  assert.equal((await post('/chat',{...b,question:'Changed'})).status,409);
  assert.equal((await post('/history',{room:'c'})).status,409);
  assert.equal((await (await post('/receipt',b)).json()).status,'done');
  assert.equal(wires.length,1);
  assert.equal(wires[0][0],'/v1/responses');
  assert.equal(wires[0][1].reasoning.effort,'high');
  assert.equal(wires[0][1].prompt_cache_options,undefined);
});
test('rolling checkpoints, paid long write once, read next and invalidate on revision',async t=>{
  const sent=[];
  const f=fixture(t,{cache:'layered',bootstrap:'sample '.repeat(1300),approveLong:({now})=>({
    id:'grant',authorized:true,stable:true,index:2,validUntil:now+1000,tokens:1300,misses:4,
    expectedNetMicros:500,headroomMicros:20000})},wire=>{
      sent.push(wire);
      if(sent.length!==3)return ok();
      return ok(undefined,{input_tokens:1400,output_tokens:20,input_tokens_details:{cached_tokens:0,cache_write_tokens:1310,
        cache_write_tokens_details:{ttl_12h_tokens:1300,ttl_30m_tokens:10}}});
    });
  await f.ask();await f.ask();
  const a=await f.ask();
  assert.equal(a.layer,'write');
  assert.equal(a.usage[0].paid,17363);
  f.reopen();
  assert.equal((await f.ask()).layer,'read');
  const marker=(i,k)=>sent[i].input[k].content[0].prompt_cache_breakpoint;
  assert.equal(marker(2,2).ttl,'12h');
  assert.equal(marker(3,2).ttl,undefined);
  assert.equal(marker(3,4).mode,'explicit');assert.equal(marker(3,6).mode,'explicit');
  assert.equal(sent[3].input.at(-1).content,'sample 4');
  assert.equal(sent[3].prompt_cache_options.ttl,'30m');
  f.host.cfg.revision='changed';f.host.cfg.approveLong=undefined;
  assert.equal((await f.ask()).layer,'none');
  assert.equal(charge({input:100,output:1,cacheWrite:80},rates),undefined);
});
test('missing usage retains reservation through restart, denied and over-budget never dispatch',async t=>{
  let count=0;
  const f=fixture(t,{},()=>{count++;return {status:'completed'};});
  const b={id:'maybe_charged',question:'test'};
  await assert.rejects(f.ask(b),/unconfirmed/);
  f.reopen();
  assert.equal(f.host.store.status(b.id).status,'unknown');
  assert.ok(f.host.store.unknown(b.id));
  await assert.rejects(f.ask(b),/unconfirmed/);
  f.host.cfg.budget={day:1,month:2};
  await assert.rejects(f.ask(),/budget/);
  f.host.cfg.allowProcess=false;
  await assert.rejects(f.ask(),/disabled/);
  assert.equal(count,1);
});
test('handoff is explicit, versioned, single-use, revocable and expires',async t=>{
  const wires=[],f=fixture(t,{handoff:true},w=>{wires.push(w);return ok();});
  const s=f.host.store;
  const {id}=await f.ask({question:'orchid'});
  const send=(action,expected,turn=id)=>s.transfer({origin:'a',target:'b',action,expected,id:turn}).revision;
  let rev=send('publish',null);
  assert.throws(()=>send('publish',null),/conflict/);
  await f.ask({room:'b'});
  assert.ok(!JSON.stringify(wires.at(-1)).includes('orchid'));
  await f.ask({room:'b',accept:rev});
  assert.match(wires.at(-1).input.at(-1).content,/orchid/);
  await assert.rejects(f.ask({room:'b',accept:rev}),/conflict/);
  rev=send('publish',rev);
  rev=send('revoke',rev);
  assert.equal(s.link('b'),null);
  rev=send('publish',rev);
  f.advance(86400000);assert.equal(s.link('b'),null);
  send('publish',rev);
  await f.ask({replace:id});
  assert.equal(s.link('b'),null);
  assert.equal(s.history('a').length,1);
});
test('image leaves window, archived original read through two scoped tool calls',async t=>{
  const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const wires=[],f=fixture(t,{photos:true,imageWindow:1},w=>{
    wires.push(w);
    if(wires.length===3)return ok([call('photo_history',{op:'list',handle:null})]);
    if(wires.length===4){
      const {items}=JSON.parse(w.input.at(-1).output);
      return ok([{type:'reasoning',encrypted_content:'opaque'},call('photo_history',{op:'read',handle:items[0].handle},'original')]);
    }
    return ok();
  });
  await f.ask({photos:true,photo:png});
  await f.ask({photos:true});
  f.reopen();
  const result=await f.ask({photos:true});
  assert.equal(result.calls,3);
  assert.equal(wires[1].input[2].content[1].image_url,png);
  assert.ok(!JSON.stringify(wires[2]).includes(png));
  const last=wires.at(-1);
  assert.equal(last.input.at(-1).output[0].image_url,png);
  assert.equal(last.input.at(-3).encrypted_content,'opaque');
  assert.equal(last.tool_choice,'none');
  assert.equal(JSON.stringify(last).split(png).length,2);
  assert.equal(f.host.store.photoPage({roomId:'b'}).length,0);
});
test('compaction count, compact, recount, reuse, edit invalidation and reservation',async()=>{
  const pairs=Array.from({length:26},(_,i)=>({message:'q',reply:'a',sourceUserId:i,sourceAssistantId:i,sourceAssistantVersion:'one'}));
  let state,receipt;const paths=[];
  const post=async path=>{
    paths.push(path);
    return Response.json(path.endsWith('compact')?{object:'response.compaction',output:[{type:'compaction',encrypted_content:'opaque'}],
      usage:{input_tokens:48000,output_tokens:500}}:{input_tokens:paths.length===1?48000:500});
  };
  const run=(allow,hold=()=>u=>receipt=u)=>prepareCompaction('unit',{pairs,triggerTokens:64000,
    load:async()=>state,save:async(_,v)=>{state=v;return true;}},post,new AbortController().signal,
    allow,()=>{},hold,0,()=>1500,rates);
  assert.equal(await run(true,()=>undefined),undefined);assert.equal(paths.length,0);
  const first=await run(true);
  assert.equal(first.tail.length,20);
  assert.equal(state.covered,16);
  assert.equal(receipt.chargedMicros,255000);
  assert.equal(paths.length,3);
  assert.deepEqual(await run(false),first);
  pairs[0].sourceAssistantVersion='two';
  assert.equal(await run(false),undefined);
  assert.equal(paths.length,3);
});
test('planner, separate lanes, soft candidate limit, version and room authorization',async()=>{
  const ctx={owner:'operator',room:'a',purpose:'chat'},signal=new AbortController().signal;
  const make=id=>({id,owner:ctx.owner,rooms:['a'],active:true,deleted:false,read:true,process:true,version:'1',text:'orchid catalog'});
  const rows=[make('primary'),...['x','y'].map(id=>({...make(id),text:'festival',vector:[0.5,Math.sqrt(0.75)]})),
    {...make('other'),rooms:['b']}];
  const port=records(()=>rows,async(_,query)=>{assert.equal(query,'market');return [1,0];});
  const p=await queryPlan('orchid',[],async()=>({intent:'search',queries:['festival']}),signal);
  assert.equal(p.length,2);
  const r=await retrieve(port,ctx,[{lexical:'orchid',semantic:'market'}],[],signal);
  assert.deepEqual(r.map(x=>x.result.grade),['match','candidate']);
  assert.ok(await r[0].verify());rows[0].version='2';assert.ok(!await r[0].verify());
});
test('optional planner is separately metered and evidence follows the checkpoint',async t=>{
  const row={id:'one',owner:'operator',rooms:['a'],active:true,deleted:false,read:true,process:true,version:'1',text:'orchid catalog'};
  const wires=[];
  const f=fixture(t,{memory:records(()=>[row]),cache:'rolling',prefetch:true,planner:'model',planningBudget:{day:50000,month:100000}},
    w=>{wires.push(w);return w.text?ok([message(JSON.stringify({intent:'search',queries:['orchid']}))]):ok();});
  const r=await f.ask({recall:true});
  assert.equal(wires[0].text.format.name,'query_plan');
  assert.equal(r.evidence,1);
  assert.deepEqual(r.usage.map(x=>x.lane),['planner','chat']);
  assert.equal(wires[1].input[1].content[0].prompt_cache_breakpoint.mode,'explicit');
  assert.match(wires[1].input.at(-1).content,/orchid catalog/);
});
test('model tool loop checks authorization after tool result',async t=>{
  const row={id:'entry',owner:'operator',rooms:['a'],active:true,deleted:false,read:true,process:true,version:'1',text:'orchid catalog'};
  let calls=0;
  const f=fixture(t,{memory:records(()=>[row])},wire=>{
    if(!calls++)return ok([call('memory_search',{lexical:'orchid',semantic:null})]);
    assert.match(wire.input.at(-1).output,/orchid catalog/);
    row.process=false;return ok();
  });
  await assert.rejects(f.ask({recall:true}),/revoked/);
  assert.equal(calls,2);
  assert.equal(f.host.store.history('a').length,0);
});
