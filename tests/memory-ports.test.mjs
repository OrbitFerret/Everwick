import {openAITransport} from '../memory/dreaming/transport.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {notionPageReader} from '../memory/notion.mjs';
import {mountHandoff} from '../memory/bridge/mcp.mjs';
import {assembleMemoryBootstrap} from '../memory/bootstrap.mjs';

test('model transport is opt-in and rejects a different endpoint or retention',async()=>{
  assert.throws(()=>openAITransport(''));
  const send=openAITransport('fixture',()=>assert.fail('transport should not run'));
  await assert.rejects(send('https://example.invalid',{model:'gpt-5.5',store:false}),/destination/);
  await assert.rejects(send('https://api.openai.com/v1/responses',{model:'gpt-5.5',store:true}),/destination/);
});
test('bootstrap requires configured keys, deduplicates and bounds excerpts',()=>{
  const entry={id:'keel',title:'Workshop',text:'船'.repeat(201),canonicalKey:'keel',updatedAt:'v1'};
  const b={root:[entry],core:[{...entry,id:'crew',canonicalKey:'crew'}]};
  const base={signals:[entry],currentContext:null};
  assert.throws(()=>assembleMemoryBootstrap(b,base,1,['missing']));
  const built=assembleMemoryBootstrap(b,base,1,['keel']);
  assert.equal(built.sourceExcerpts.length,2);
  assert.equal(built.sourceExcerpts[0].text.length,150);
});
test('Notion checks direct parent, access before and after, truncation and version',async()=>{
  const id=randomUUID().replaceAll('-',''),parent=randomUUID(), version='2033-05-01T10:00:00Z';
  const page={object:'page',id,parent:{type:'page_id',page_id:parent},in_trash:false,last_edited_time:version};
  const body={object:'page_markdown',id,truncated:false,unknown_block_ids:[],markdown:'船坞'};
  const read=notionPageReader('fixture',async url=>Response.json(url.includes('markdown')?body:page),parent);
  const get=()=>read(()=>true,id,version);
  assert.equal((await get()).body,'船坞');
  let n=0;await assert.rejects(read(()=>++n===1,id,version));
  body.truncated=true;await assert.rejects(get());
  body.truncated=false;page.last_edited_time='2034-01-01';await assert.rejects(get());
  page.last_edited_time=version;page.parent.page_id=randomUUID();await assert.rejects(get());
});
test('MCP method visibility and invocation independently check scope, resource, expiry and origin',async()=>{
  const resource='https://example.invalid/mcp';
  let handler, count=0;
  const auth={endpoint:'official',binding:'tali',audience:resource,expires:Date.now()+60000,scopes:['handoff:status']};
  mountHandoff({post:(url,opts,fn)=>{handler=fn}},{resource,origins:[],authenticate:async()=>auth,
    operate:async()=>{count++;return {revision:2}}});
  const call=(name,origin)=>handler({headers:{authorization:'Bearer fixture',host:'example.invalid',origin},
    body:{id:1,jsonrpc:'2.0',method:name?'tools/call':'tools/list',params:{name}}},
    {header(){return this},code(c){return {send:()=>c}}});
  assert.deepEqual((await call()).result.tools.map(x=>x.name),['handoff_status']);
  assert.ok((await call('handoff_read')).error);
  assert.equal(await call('handoff_status','https://other.invalid'),403);
  assert.equal((await call('handoff_status')).result.isError,undefined);
  auth.audience+='x';assert.equal(await call(),401);
  auth.audience=resource;auth.expires=0;assert.equal(await call(),401);
  assert.equal(count,1);
});
