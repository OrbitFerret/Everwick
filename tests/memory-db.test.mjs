import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {createBridge} from '../memory/bridge/state.mjs';
import {supabaseMemory} from '../memory/supabase.mjs';
import {retrieve} from '../memory/index.mjs';

test('fresh migrations, identity boundary, review, retrieval and two-way handoff',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
  // Only the identity provider is substituted. The functions and grants run inside PostgreSQL.
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create function auth.uid() returns uuid language sql stable as
    $$select nullif(current_setting('test.subject',true),'')::uuid$$;`);
  for(const path of ['01-base','02-review','03-handoff','04-window'])
    await db.exec(await readFile(new URL('../memory/sql/'+path+'.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../examples/memory.sql',import.meta.url),'utf8'));
  const sample=await q("select ew_memory.window_for(owner_id) as data from ew_memory.memory_profiles where name='Driftwood'");
  assert.deepEqual(sample[0].data.map(d=>d.section),['root','signal']);
  const owner=randomUUID(), stranger=randomUUID();
  const [{id:profile}]=await q("insert into ew_memory.memory_profiles(name,owner_id) values ('Sora',$1) returning id",[owner]);
  await q("insert into ew_memory.memory_profiles(name,owner_id) values ('Tali',$1)",[stranger]);
  const login=async id=>{
    await db.exec('reset role');
    await q("select set_config('test.subject',$1,false)",[id]);
    await db.exec('set role authenticated');
  };
  const submit=(key,privacy='normal',text='塔梨在码头学习修复木船。',kind='fragment')=>
    q("select public.ew_submit($1,$2,'木船',$3,'见学习记录',$4) as result",[key,kind,text,privacy]).then(x=>x[0].result);
  const lookup=()=>q("select * from public.ew_lookup('木船')");
  const decide=(id,ver=1,state='reviewed')=>q("select ew_memory.decide($1,$2,$3,$4,'manual')",[profile,id,ver,state]);
  await t.test('deny anon and direct SQL, enforce ownership, idempotency and stale decision checks',async()=>{
    assert.equal((await q("select count(*)::int n from pg_tables where schemaname='ew_memory' and rowsecurity"))[0].n,9);
    await db.exec('set role anon');
    await assert.rejects(lookup,/permission denied/);
    await assert.rejects(submit('key'),/permission denied/);
    await db.exec('reset role; set role service_role');
    await assert.rejects(lookup,/permission denied/);
    await assert.rejects(decide(randomUUID()),/permission denied/);
    await login(owner);
    await assert.rejects(q('select * from ew_memory.memories'),/permission denied/);
    await assert.rejects(submit('k','normal','x','root'));
    await assert.rejects(submit('k','sensitive'));
    assert.equal((await q("select public.ew_submit('quiet','signal','Schedule','Pending','Possible change') as d"))[0].d.status,'candidate');
    const a=await submit('boat'), b=await submit('harbor','private'), c=await submit('bad');
    assert.equal(a.status,'candidate');
    assert.deepEqual(a,await submit('boat'));
    await assert.rejects(submit('boat','normal','changed'),/conflict/);
    assert.deepEqual(await lookup(),[]);
    await assert.rejects(decide(a.id),/permission denied/);
    await db.exec('reset role');
    await assert.rejects(decide(a.id,2));
    await decide(a.id);await decide(b.id);await decide(c.id,1,'rejected');
    await assert.rejects(decide(a.id,1));
    assert.equal((await q('select * from ew_memory.memory_versions')).length,4);
    await login(stranger);assert.deepEqual(await lookup(),[]);
    assert.deepEqual((await q("select public.ew_window() as w"))[0].w,[]);
    await login(owner);assert.deepEqual((await lookup()).map(x=>x.id),[a.id]);
    assert.equal((await submit('boat')).status,'reviewed');
  });
  await t.test('Supabase port revalidates through the same SQL and enforces room consent',async()=>{
    const ctx={owner,room:'studio'};
    // Substitute HTTP only, including the per-request Auth check.
    const port=supabaseMemory({url:'https://example.invalid',owner,publishableKey:'fixture',
      accessToken:()=> 'fixture',authorize:c=>c.room==='studio',
      request:async(url,{body})=>{
        if(url.endsWith('/user'))return Response.json({id:owner});
        const b=JSON.parse(body);
        return Response.json(await q('select * from public.ew_lookup($1,$2,$3)',[b.p_query??'',b.p_id,b.p_version]));
      }});
    const [hit]=await retrieve(port,ctx,[{lexical:'木船',semantic:null}],[],new AbortController().signal);
    assert.match(hit.result.text,/木船/);assert.equal(await hit.verify(),true);
    await assert.rejects(port.window({...ctx,room:'other'}));
    await login(stranger);assert.ok(!(await hit.verify()));
    await db.exec('reset role');
  });
  await t.test('pointer registration works without creating a candidate',async()=>{
    const url='https://notion.so/'+randomUUID().replaceAll('-','');
    const add=title=>q("select ew_memory.register_diary($1,'2033-05-08',$2,null,$3,'2033-05-08T12:00Z')",[owner,title,url]);
    assert.deepEqual(await add('纸船日志'),await add('纸船日志'));
    await assert.rejects(add('changed'));
    assert.equal((await q("select metadata->>'status' as status from ew_memory.memories where memory_type='diary'"))[0].status,'indexed');
  });
  await t.test('metadata read, single use, reverse handoff, expiry and source revocation',async()=>{
    await db.exec('create role dock_bridge inherit in role ew_handoff');
    await q("insert into ew_memory.bridge_bindings values ('dock_bridge',$1)",[profile]);
    await db.exec('set role dock_bridge');
    await assert.rejects(q('select * from ew_memory.memories'),/permission denied/);
    await assert.rejects(q("insert into ew_memory.handoff_publications values ('another','x','id','v')"),/row-level security/);
    let now=1000, active=true;
    const principals=new Map(['official','hosted'].map(endpoint=>[endpoint,{profile,endpoint,actions:['publish','read','resume','status','ignore','revoke']}]));
    const op=await createBridge(db,principals,async()=>({authorized:true,shareable:true,active,time:2000,version:'v1',excerpt:'木舵'}),()=>now);
    await op('official','publish',{revision:0,snapshot:'修船'});
    assert.equal((await op('hosted','read')).excerpt,undefined);
    assert.equal((await op('hosted','resume',{revision:1})).excerpt,'修船');
    await assert.rejects(op('hosted','resume',{revision:1}));
    now=2000;await op('hosted','publish',{revision:2,sourceId:'deck',version:'v1'});
    active=false;assert.equal((await op('official','read')).state,'invalid');
    now+=86400000;assert.equal((await op('official','read')).state,'expired');
    await assert.rejects(op('unknown','status'));
  });
});
