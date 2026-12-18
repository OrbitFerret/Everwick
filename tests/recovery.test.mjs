import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fixture,ok} from './fixture.mjs';
import {openRuntime} from '../host/runtime.mjs';
import {randomBytes} from 'node:crypto';

test('offline recovery releases stale room and preserves unresolved cost and request ID',async t=>{
  const f=fixture(t);
  const {store,fence}=f.host;
  const request='abandoned_request';
  store.begin('a',request,'old');
  store.reserve(request,'chat',10000,f.cfg.budget);
  fence();
  const config=join(f.cfg.dir,'recovery.mjs');
  writeFileSync(config,'export default {...'+JSON.stringify({...f.cfg,enabled:false})+',authorize:()=>false}');
  const command=spawnSync(process.execPath,['bin/recover.mjs',config,'--quarantine-offline'],{encoding:'utf8',timeout:10000});
  assert.equal(command.status,0,command.stderr);
  assert.equal(JSON.parse(command.stdout).idle,true);
  assert.equal(store.status(request).status,'unknown');
  assert.equal(store.receipt(request)[0].held,10000);
  assert.throws(()=>store.begin('a',request,'old'),/unconfirmed/);
  await f.ask();
  assert.throws(()=>openRuntime({...f.cfg,keyHex:randomBytes(32).toString('hex')}),/profile_mismatch/);
});
test('no opt-out bypass by tools and no retries on ambiguous cache write receipts',async t=>{
  const sent=[];
  const f=fixture(t,{cache:'rolling',memory:{},prefetch:true,planner:()=>{throw Error('unexpected planner');}},
    wire=>{sent.push(wire);return ok(undefined,{input_tokens:100,output_tokens:1});});
  await assert.rejects(f.ask({recall:true,question:'不要回忆'}),/unconfirmed/);
  assert.deepEqual(sent[0].tools,[]);
  assert.equal(f.host.store.unknown('question_num_1'),true);
});
test('two in-flight requests in one room cannot both reach the provider',async t=>{
  let finish,n=0,start;
  const ready=new Promise(r=>start=r);
  const f=fixture(t,{},()=>new Promise(r=>{n++;finish=r;start();}));
  const running=f.ask();
  await ready;
  await assert.rejects(f.ask(),/busy/);
  finish(ok());await running;
  assert.equal(n,1);
});
