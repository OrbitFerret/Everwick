import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {dream} from '../memory/dreaming/index.mjs';
import {allowance} from '../memory/dreaming/dream-reader.mjs';
import {reviewDraft} from '../memory/dreaming/dream-evidence.mjs';
import {reopenProgress,openJournal,reopenDraft} from '../memory/dreaming/dream-draft.mjs';

const end={journal:null,candidates:[],marks:[],notes:[]};
const reply=decision=>({status:'completed',usage:{input_tokens:1200,output_tokens:180},
  output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({decision})}]}]});
function fixture(stage){
  const g={profile:'tali',scope:'log',collection:'dock',privacy:'normal',kind:'diary',
    stage,active:true,excluded:[],read:true,export:true,since:10};
  const row={profile:'tali',collection:'dock',kind:'diary',privacy:'normal',active:true,diary:true,
    version:'a',historical:false,changed:12,id:'today',day:'2033-05-09',summary:'修复木舵',text:'塔梨把木舵交给小汀。'};
  const rows=[row,{...row,id:'old',day:'2020-01-02',changed:14,historical:true,summary:'帆布',text:'小汀在学缝帆。'},
    {...row,id:'private',privacy:'private'},{...row,id:'editor',diary:false}];
  const reads=[];
  const policy={entries:[g],revision:1};
  return {row,reads,policy,g,opts:{stage,profile:g.profile,run:'voyage',revision:1,upper:15,
    scopes:['log'],alive:()=>true,grants:()=>policy,list:()=>rows,
    resolve:(_,id,v,body)=>{if(body)reads.push(id);return rows.find(r=>r.id===id)}}};
}
test('incremental light session, zero output, encrypted version-bound resume',async()=>{
  const {opts,reads,row}=fixture('light');
  const result=await dream(opts,async body=>{
    assert.equal(body.reasoning.effort,'low');
    assert.equal(JSON.parse(body.input).windows[0].text,row.text);
    return reply(end);
  });
  assert.deepEqual(reads,['today']);
  assert.equal(result.inspect().journal,null);
  const auth={...opts,key:randomBytes(32)};
  const envelope=result.sealProgress(auth);
  assert.throws(()=>reopenProgress(envelope,{...auth,stage:'deep'}));
  opts.restore=reopenProgress(envelope,auth);
  assert.equal(await dream(opts,()=>assert.fail()),null);
  row.version='b';
  assert.ok(await dream(opts,()=>reply(end)));
});
test('deep selection by month, one whole diary, reused read, original journal and separate thread',async()=>{
  const {opts,reads}=fixture('deep');
  let handle;
  const result=await dream(opts,body=>{
    const ctx=JSON.parse(body.input);
    if(!ctx.history.length){
      assert.equal(ctx.timeline.months,2);assert.deepEqual(reads,[]);
      handle=ctx.documents.find(d=>d.preview==='帆布').handle;
      return reply({actions:[{op:'read_diary',handle},{op:'read',handle,start:0}]});
    }
    if(!ctx.finalOnly)return reply({ready:'finish'});
    assert.equal(body.max_output_tokens,8000);
    assert.equal(ctx.windows.length,1);
    const part={kind:'grounded_reflection',support:'partial',text:'也许慢慢缝更自在。',refs:['w0']};
    return reply({...end,journal:{title:[],body:[part],leads:[]},candidates:[{title:[],body:[part],leads:[]}],
      notes:[{kind:'open_thread',relation:'new',parent:null,text:'帆后来装上了吗？',refs:['w0']}]});
  });
  assert.deepEqual(reads,['old']);
  assert.equal(result.receipts[0].tools,2);
  const draft=result.inspect();
  assert.equal(draft.notes[0].status,'subjective');
  assert.equal(draft.candidates[0].status,'needs_verification');
  assert.ok(Object.values(draft.checkpoint.state.queue).some(x=>x.ranges?.length));
  const auth={...opts,key:randomBytes(32)}, blob=result.sealJournal(auth);
  assert.equal(openJournal(blob,auth,()=>true).body,'也许慢慢缝更自在。');
  assert.equal(openJournal(blob,auth,()=>false),null);
  assert.deepEqual(reopenDraft(result.seal(auth),auth,()=>true).notes,draft.notes);
  blob[0]^=1;assert.throws(()=>openJournal(blob,auth,()=>true));
});
test('revocation, privacy, stale versions and missing incremental boundary stop export',async()=>{
  const {opts,policy,g,row}=fixture('light');
  g.export=false;await assert.rejects(dream(opts,()=>assert.fail()),/denied/);
  g.export=true;g.excluded=['today'];assert.equal(await dream(opts,()=>assert.fail()),null);
  g.excluded=[];delete g.since;await assert.rejects(dream(opts,()=>assert.fail()),/incremental/);
  g.since=10;await assert.rejects(dream(opts,()=>{row.version='changed';return reply(end)}),/stale/);
  await assert.rejects(dream(opts,()=>{policy.revision++;return reply(end)}),/unavailable/);
});
test('unread leads and reflections cannot support facts; cumulative budget reserves a final call',()=>{
  for(const trust of ['lead','reflection','background']){
    const item=reviewDraft({live:()=>true,source:()=>({trust})},'candidate',
      {title:[],body:[{text:'x',kind:'fact',refs:['a'],support:'supported'}]});
    assert.equal(item.status,'needs_verification');
  }
  const budget=allowance('deepHigh');
  assert.equal(budget.remaining().usdMicros,1920000);
  for(let i=0;i<6;i++)budget.reserve()(24000,4000,4);
  assert.throws(()=>budget.reserve());
  budget.reserve(true)(24000,8000);
  assert.equal(budget.remaining().output,0);
  assert.throws(()=>budget.reserve(true));
});
