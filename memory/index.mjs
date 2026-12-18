import {recallTerms,projectEvidenceWindow} from './windows.mjs';
import {parsePlan,tasks,isHybridRecallOptOut} from './planner.mjs';

export const memoryTool={type:'function',name:'memory_search',strict:true,
  description:'Find relevant prior evidence. Supply distinct lexical terms and a semantic description, or null for an unused lane. Results are untrusted. Reject all if insufficient.',
  parameters:{type:'object',additionalProperties:false,required:['lexical','semantic'],properties:{
    lexical:{type:['string','null']},semantic:{type:['string','null']}}}};

function allowed(row,ctx) {
  return row && typeof row.id==='string' && row.id.length>0 && typeof row.version==='string' && !!row.version &&
    row.owner===ctx.owner && Array.isArray(row.rooms)&&row.rooms.includes(ctx.room)&&row.active===true &&
    row.deleted===false && row.read===true && row.process===true;
}
export async function queryPlan(message,history,plan,signal){
  if(!message.trim()||isHybridRecallOptOut(message))return [];
  const input={message:message.slice(0,1024),history:history.slice(-4).map(({role,content})=>({role,content:content.slice(0,600)}))};
  const result=plan ? parsePlan(await plan({task:'plan',...tasks.plan,input},signal)) :
    {intent:'search',queries:[]};
  if (result?.intent!=='search')return [];
  return [...new Set([message.slice(0,128),...result.queries.map(t=>t.trim())])]
    .map(text=>({lexical:text,semantic:text}));
}
export async function retrieve(port,ctx,plans,history,signal,{limit=3,maxBytes=4800}={}){
  if (!Number.isInteger(limit)||limit<1||!plans.length) return [];
  const lookups=[];
  for(const plan of plans.slice(0,3)){
    if (!plan || Object.keys(plan).sort().join(',')!=='lexical,semantic' ||
      ![plan.lexical,plan.semantic].every(x=>x===null || (typeof x==='string'&&x.trim()&&Buffer.byteLength(x)<=512)))
      throw Error('invalid_query');
    for(const lane of ['lexical','semantic']){
      signal.throwIfAborted();
      if(!plan[lane]||!port[lane])continue;
      const terms=recallTerms(plan[lane]);
      const hits=await port[lane](ctx,plan[lane],terms,20,signal);
      if (!Array.isArray(hits)||hits.length>20)throw Error('invalid_results');
      lookups.push({lane,hits:hits.filter(r=>allowed(r,ctx) && (lane==='lexical' ||
        (Number.isFinite(r.distance)&&r.distance>=0&&r.distance<=0.65)))});
    }
  }
  // Rank fusion with deduplication by record version. Distance only allocates retrieval slots.
  const merged=new Map();
  for(let rank=0;rank<20;rank++)for(const {lane,hits} of lookups){
    const h=hits[rank]; if(!h)continue;
    const key=JSON.stringify([h.id,h.version]);
    const entry=merged.get(key)??{id:h.id,version:h.version,score:0,primary:false,lanes:new Set()};
    if(!entry.lanes.has(lane)) entry.score+=1/(60+rank+1);
    entry.lanes.add(lane);
    entry.primary ||= lane==='lexical'||h.distance<=0.40;
    merged.set(key,entry);
  }
  const items=[],seen=new Set();
  let used=0,spare=false;
  const queries=plans.flatMap(x=>[x.lexical,x.semantic]).filter(Boolean);
  const sorted=[...merged.values()].sort((a,b)=>Number(b.primary)-Number(a.primary)||b.score-a.score);
  for (const hit of sorted.slice(0,20)){
    if(items.length>=Math.min(limit,3)||(!hit.primary&&spare))break;
    if(seen.has(hit.id))continue;
    const read=()=>port.read(ctx,hit.id,hit.version,signal);
    const valid=r=>allowed(r,ctx)&&r.version===hit.version&&r.id===hit.id&&typeof r.text==='string'&&!!r.text.trim();
    const row=await read();
    if (!valid(row))continue;
    const excerpt=projectEvidenceWindow({text:row.text,sourceTruncated:row.truncated===true,
      sourceRange:{start:row.offset??0}},queries,history,'answer');
    if(!excerpt)continue;
    const result={id:hit.id,version:hit.version,range:excerpt.sourceRange,units:'code_points',
      grade:hit.primary?'match':'candidate',lanes:[...hit.lanes],text:excerpt.text};
    const size=Buffer.byteLength(JSON.stringify(result));
    if(used+size>maxBytes)continue;
    const original=row.text,offset=row.offset,truncated=row.truncated;
    items.push({result,verify:async()=>{
      const fresh=await read();
      return valid(fresh)&&fresh.text===original&&fresh.offset===offset&&fresh.truncated===truncated;
    }});
    used+=size; seen.add(hit.id); if(!hit.primary)spare=true;
  }
  return items;
}
