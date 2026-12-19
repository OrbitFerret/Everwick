import {Tiktoken} from "js-tiktoken/lite";
import ranks from "js-tiktoken/ranks/o200k_base";
import {allowance,scenarios} from "./dream-reader.mjs";
import {instructions} from "./prompts.mjs";
import {reviewDraft} from "./dream-evidence.mjs";
import {sealDraft,sealProgress,sealJournal} from "./dream-draft.mjs";

const enc=new Tiktoken(ranks);
const obj=properties=>({type:"object",properties,required:Object.keys(properties),additionalProperties:false});
const list=items=>({type:"array",items});
const str={type:"string"},num={type:"integer",minimum:0},choice=(...values)=>({type:"string",enum:values});
const part=obj({text:str,kind:choice("fact","reflection","grounded_reflection"),support:choice("supported","partial","conflicting","unknown","not_applicable"),refs:list(str)});
const note=obj({title:list(part),body:list(part),leads:list(str)});
const finish=obj({journal:{anyOf:[note,{type:"null"}]},candidates:list(note),
  marks:list(obj({handle:str,status:choice("browsed","deferred","explored")}))});
const subjectiveItem=obj({kind:choice("reflection","open_thread"),text:str,refs:list(str),
  relation:choice("new","extend","revise","rebut","continue","resolve"),parent:{type:["string","null"]}});
const noteGuide="可在 notes 独立留下主观理解 reflection 或未完问题 open_thread，也可返回空数组。手记自由书写，任何一类都可不写，无需拆分或重复手记。"+
  "refs 可空，仅指向已读启发来源。new 用空 parent，补充、修正、反驳反思用 extend、revise、rebut，继续或收束问题用 continue、resolve，parent 填已读同类旧条目的窗口 ref。"+
  "旧反思及问题仅供思考，不证明事实。可核验的事实发现仍只走 candidates 送审。";
function assessNotes(session,items){
  if(!Array.isArray(items))throw Error("notes");
  const parents=new Set();
  return items.map(item=>{
    const withheld={status:"withheld",original:item};
    if(!item||Object.keys(item).sort().join()!=="kind,parent,refs,relation,text"||
       !["reflection","open_thread"].includes(item.kind)||typeof item.text!=="string"||!item.text.trim()||
       !Array.isArray(item.refs)||item.refs.some(r=>typeof r!=="string"))return withheld;
    const {kind,text,refs,relation,parent}=item;
    const prior=parent===null?null:session.source(parent);
    const edits=kind==="reflection"?["extend","revise","rebut"]:["continue","resolve"];
    if(relation==="new"?parent!==null:(!edits.includes(relation)||prior?.kind!==kind||
       prior.trust!=="reflection"||parents.has(prior.id)))return withheld;
    const sources=[...new Set(refs)].map(r=>session.source(r));
    if(sources.some(s=>!s))return withheld;
    if(prior)parents.add(prior.id);
    return {status:"subjective",kind,text,relation,prior,sources};
  });
}
const browse=obj({op:choice("browse"),query:str,from:str,until:str,offset:num});
const read=obj({op:choice("read"),handle:str,start:num});
const whole=obj({op:choice("read_diary"),handle:str});
const explore=(n,high)=>obj({actions:{...list({anyOf:high?[browse,read,whole]:[browse,read]}),minItems:1,maxItems:n}});
const count=body=>enc.encode(JSON.stringify(body),[],[]).length+256;
const protocol="同一窗口复用 ref，pages 保留以前的查询。preview 只用于选材，readState 表示已读范围，windows 为实际回读。日期用 YYYY-MM-DD，不限留空。位置和偏移从 0 起。"+
  "标题与正文各按原文连续片段返回，text 原样拼接，保留换行。你判断每个片段的语义支持度。事实用 fact 和对应已读 refs，证据不足如实标注。"+
  "有出处的反思用 grounded_reflection，refs 只表示启发来源，supported 或 partial 描述关联，不证明解释为事实。纯感想、想象可用 reflection、not_applicable 和空 refs，不用证明。实际经历不能标作感想来免除核对。Candidate 仅提交能核验的认识。leads 只放已读且 trust 为 lead 的 ref，不放文字或事实依据。";
function day(s){
  if(s==="")return undefined;
  if(typeof s!=="string"||!/^\d{4}-\d\d-\d\d$/.test(s)||!Number.isFinite(Date.parse(s))||
     new Date(s).toISOString().slice(0,10)!==s)throw Error("date");
  return Date.parse(s);
}

export function decisionText(out){
  const messages=out.output?.filter(m=>m.type==="message")??[];
  const single=m=>m.content?.length===1&&m.content[0].type==="output_text"&&typeof m.content[0].text==="string";
  if(out.status!=="completed"||!messages.every(single))throw Error("incomplete");
  if(messages.length===1)return messages[0].content[0].text;
  // Preserve the original response. Accept only an exact duplicate of the final decision.
  const [first,last]=messages;
  if(messages.length===2&&first.role==="assistant"&&last.role==="assistant"&&
     first.phase==="commentary"&&last.phase==="final_answer"&&first.content[0].text===last.content[0].text)
    return last.content[0].text;
  throw Error("incomplete");
}

export async function runFocusedSession(options,session,respond){
  const {stage}=options;
  const high=options.preset==="deepHigh";
  if(options.preset!==undefined&&(!high||!session.boundedDiary||stage!=="deep"))throw Error("preset");
  const scenario=high?"deepHigh":stage==="deep"?"deep12":"light2";
  const policy=options.modelPolicy??{model:"gpt-5.5",effort:high?"high":"low"};
  if(policy.model!=="gpt-5.5"||policy.effort!==(high?"high":"low"))throw Error("unsupported dream policy");
  const [calls,input]=scenarios[scenario],budget=allowance(scenario,options.finalOutputReserve);
  // Optional projection is part of the same final decision, including schema costs.
  const baseSchema=options.projection===true?obj({...finish.properties,
    brief:{anyOf:[obj({theme:str,summary:str,insight:str}),{type:"null"}]}}):finish;
  const subjective=options.subjective===true;
  const endSchema=subjective?obj({...baseSchema.properties,notes:list(subjectiveItem)}):baseSchema;
  const dedicated=high&&budget.outputLimit(true)===8000;
  const history=[],receipts=[];
  let reserveReached=false;
  for(let i=0;i<calls;i++){
    const remaining=budget.remaining();
    const limit=remaining.calls===1||!budget.canExplore()||reserveReached?0:Math.min(4,remaining.tools);
    const final=limit===0,output=budget.outputLimit(final);
    const ready=obj({ready:choice("finish")});
    const schema=obj({decision:final?endSchema:{anyOf:[dedicated?ready:endSchema,explore(limit,high)]}});
    const body={model:policy.model,service_tier:"default",store:false,reasoning:{effort:policy.effort},
      instructions:instructions(stage)+"\n"+protocol+(session.scopeNote?"\n"+session.scopeNote:"")+
        (subjective?"\n"+noteGuide:"")+
        (options.projection===true?"\n仅在结束且有手记时，可在 brief 附简短主题、摘要和主观反思。不要复制全文、原素材或探索轨迹。无合适摘要填 null。旧梦 reflection 不能证明用户事实。":"")+
        (dedicated?"\n探索时可随时用 ready=finish 结束探索，下一次专门收尾。finalOnly 时不再调用工具，可以不写手记或候选。":"")+
        (high?"\nread_diary 可一次读完不超过 3200 码点的日记，占一次工具额度，返回多个 ref。较长的用 read 按需读。input_reserve 表示该次结果未纳入上下文。":""),
      input:JSON.stringify({...session.context(final),history,actionLimit:limit,finalOnly:final,
        callsAfterThis:remaining.calls-1,toolsRemaining:remaining.tools}),
      max_output_tokens:output,text:{format:{type:"json_schema",name:"dream_step",strict:true,schema}}};
    const estimate=count(body);
    if(estimate>input)throw Error("input reserve");
    const settle=budget.reserve(final);
    await session.validate();
    const out=await respond(body);
    await session.validate();
    const {input_tokens:a,output_tokens:b,input_tokens_details:details}=out.usage??{};
    const cached=details?.cached_tokens??0;
    if(!Number.isSafeInteger(cached)||cached<0||cached>a)throw Error("usage");
    const d=JSON.parse(decisionText(out)).decision;
    const actions=d.actions??[];
    if(!Array.isArray(actions)||actions.length>limit)throw Error("action limit");
    // Count all requested actions, including cache hits. A hit saves work, never buys more calls.
    settle(a,b,actions.length);
    receipts.push({estimate,outputLimit:output,input:a,output:b,cached,reasoning:out.usage.output_tokens_details?.reasoning_tokens??null,
      usdMicros:5*(a-cached)+0.5*cached+30*b,tools:actions.length});
    if(dedicated&&!final&&!actions.length){
      if(d.ready!=="finish"||Object.keys(d).length!==1)throw Error("expected exploration or finish request");
      reserveReached=true;
      continue;
    }
    if(actions.length){
      if(Object.keys(d).length!==1)throw Error("mixed decision");
      const batch=actions.map(t=>t.op==="browse"?{...t,from:day(t.from),until:day(t.until)}:t);
      const replies=await session.dispatch(batch,(ctx,results)=>{
        // Price the complete next input, including repeated context and a margin for this batch.
        const preview=JSON.stringify({...ctx,history:[...history,results],actionLimit:4,finalOnly:false,
          callsAfterThis:remaining.calls-2,toolsRemaining:remaining.tools-actions.length});
        // Even the first accepted batch must leave room for the larger final output schema.
        const reserveSchema=obj({decision:{anyOf:[endSchema,explore(4,high)]}});
        return count({...body,input:preview,text:{format:{...body.text.format,schema:reserveSchema}}})<=input-256;
      });
      history.push(replies);
      reserveReached=replies.some(x=>x.error==="input_reserve");
      continue;
    }
    if(!Array.isArray(d.candidates)||!Array.isArray(d.marks)||!Object.hasOwn(d,"journal"))throw Error("decision");
    const journal=d.journal===null?null:reviewDraft(session,"journal",d.journal);
    const candidates=d.candidates.map(c=>reviewDraft(session,"candidate",c));
    const issues=[];
    if([journal,...candidates].some(x=>x?.status==="needs_verification"))issues.push("coverage");
    let checkpoint;
    // Only the manual host has an independent, version-bound reading ledger.
    // A failed draft is still withheld. A bad disposition cannot erase observed reads.
    if((!issues.length||session.observedReading||subjective)&&session.live()){
      try{checkpoint=session.checkpoint(d.marks);}catch{
        issues.push("checkpoint");
        if(session.observedReading&&session.live())checkpoint=session.checkpoint([]);
      }
    }
    // Never release a stale draft, including after a later revocation. Retain original
    // text and per-item disposition locally for the reviewer.
    const review={journal,candidates,issues,...(options.projection===true&&journal?{brief:d.brief??null}:{}),
      ...(subjective?{notes:assessNotes(session,d.notes)}:{})};
    const profile=options.profile;
    return {receipts,history,stats:session.stats(),remaining:budget.remaining(),
      boundTo:(owner,mode)=>profile===owner&&stage===mode,
      ...(subjective?{notesForArchive:run=>{
        if(!run||!session.live()||(session.run&&session.run!==run))throw Error("stale or revoked");
        return structuredClone({notes:review.notes,dependencies:session.dependencies()});
      }}:{}),
      sealJournal:({run,key})=>{
        if(!session.live()||(session.run&&session.run!==run))throw Error("stale or revoked");
        return journal?.status==="journal_draft"?sealJournal({profile,stage,run,key},session.dependencies(),journal):null;
      },
      sealProgress:({run,key})=>{
        if(!session.live()||(session.run&&session.run!==run))throw Error("stale or revoked");
        return sealProgress({profile,stage,run,key},checkpoint);
      },
      seal:({run,key})=>{
        if(!session.live()||(session.run&&session.run!==run))throw Error("stale or revoked");
        return sealDraft({profile,stage,run,key},session.dependencies(),review);
      },
      inspect:()=>session.live()?structuredClone({...review,checkpoint}):
        {issues:["stale_or_revoked"],status:"needs_verification",withheld:true}};
  }
  throw Error("unfinished");
}
