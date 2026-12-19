import {createHash} from "node:crypto";
import {timeline,addCoverage,previousRead,historyNote} from "./dream-history.mjs";

const deny=()=>{throw Error("everwick source unavailable");};
const digest=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
function trustFor(kind){
 if(backgroundKinds.has(kind))return "background";
 if(kind==="candidate")return "lead";
 if(["reflection","open_thread","journal"].includes(kind))return "reflection";
 if(["diary","memory","original"].includes(kind))return "evidence";
 deny();
}
const backgroundKinds=new Set(["identity","root","relationship","milestones"]);

// Only the authenticated host supplies scope handles. Never import the dry-run inventory.
export async function manualSession({profile,policy,runtime,run,stage,revision,scopes,upper,restore,alive}){
 const deep=stage==="deep",scope=digest(["everwick",profile,stage]);
 if(!profile||!run||(!deep&&stage!=="light")||!Number.isSafeInteger(upper)||!scopes?.length||
    new Set(scopes).size!==scopes.length||restore&&restore.scope!==scope)deny();
 if(!Number.isSafeInteger(revision))deny();
 const live=()=>alive()===true&&policy.status().revision===revision;
 function verify(){if(!live())deny();}
 const prior=restore?.state.queue??{},queue=structuredClone(prior),snapshot={scope,state:{queue,cycle:(restore?.state.cycle??0)+1}};
 const done=(_,key,v)=>prior[key]?.hash===v&&
   (prior[key].status==="explored"||prior[key].complete===true&&prior[key].status!=="deferred");
 const rows=[],background=[],used=new Map(),loaded=new Map(),handles=new Map(),windows=new Map(),pages=new Map();
 for(const s of scopes){
   verify();
   const g=policy.permit(stage,s,revision,"export");
   if(g.profile!==profile||g.read!==true||g.export!==true)deny();
   if(!deep&&backgroundKinds.has(g.kind))continue;
   const src=await runtime.start({stage,revision,scope:s,purpose:"export",upper,done});
   let after=null;
   do{
     verify();
     const page=await src.page(after);
     if(page.next&&page.next===after)deny();
     for(const x of page.items){
       if(x.kind!==g.kind||!x.version||typeof x.key!=="string"||!x.key||x.key in Object.prototype||
          !Number.isFinite(x.changed)||x.changed>upper||x.trust!==trustFor(g.kind))deny();
       if(!queue[x.key]||queue[x.key].hash!==x.version)queue[x.key]={hash:x.version,status:"unseen"};
       const d={...x,id:x.key,hash:x.version,src,scope:s,time:x.day?Date.parse(x.day):null,status:queue[x.key].status,refs:[]};
       if(backgroundKinds.has(x.kind))background.push(d);
       else rows.push(d);
     }
     after=page.next;
   }while(after);
 }
 verify();
 if(!rows.some(d=>!["lead","background"].includes(d.trust)))return null;
 const entries=new Map(rows.map(d=>[d.id,d]));
 if(entries.size!==rows.length)deny();
 const backdrop=[],initial=[];
 const use=d=>{used.set(d.id,d);return d;};
 const register=d=>{
   if(!d.handle){d.handle="d"+handles.size;handles.set(d.handle,use(d));}
   return d;
 };
 async function load(d){
   verify();
   if(!loaded.has(d.id)){
     const item=await d.src.read(d.token);
     verify();
     if(item.key!==d.id||item.version!==d.hash||item.trust!==d.trust)deny();
     const chars=Array.from(item.text);
     loaded.set(d.id,chars);d.length=chars.length;
     if(d.kind==="original")d.role=item.role;
   }
   return loaded.get(d.id);
 }
 async function read(d,start){
   const chars=await load(d);
   if(!Number.isSafeInteger(start)||start<0||start>=chars.length)return {error:"range"};
   const old=d.refs.find(ref=>windows.get(ref).start===start);
   if(old)return {ref:old,reused:true};
   const end=Math.min(chars.length,start+600),ref="w"+windows.size;
   windows.set(ref,{handle:d.handle,ref,start,end,text:chars.slice(start,end).join(""),trust:d.trust,next:end<chars.length?end:null});
   d.refs.push(ref);return {ref};
 }
 rows.sort((a,b)=>(queue[a.id].offered??0)-(queue[b.id].offered??0)||a.changed-b.changed||a.id.localeCompare(b.id));
 const overview=deep?timeline(rows,snapshot,register):undefined;
 if(deep){
   for(const d of background)backdrop.push({kind:d.kind,text:(await load(use(d))).join("")});
 }else{
   for(const d of rows.filter(d=>d.trust!=="lead").slice(0,3)){
     await load(register(d));
     initial.push((await read(d,previousRead(snapshot,d).next??0)).ref);
   }
 }
 const card=d=>({handle:d.handle,kind:d.kind,trust:d.trust,role:d.role,time:d.time,changed:d.changed,
   length:d.length,refs:d.refs,status:d.status,previous:d.length||queue[d.id].ranges?.length?previousRead(snapshot,d):undefined,
   preview:d.refs.length?undefined:d.preview});
 // Directory previews are distinct from evidence. No database IDs or room names in the request.
 async function preview(d){
   if(d.preview!==undefined||d.refs.length)return;
   if(d.kind==="diary"&&d.src.metadataOnlyPreview===true){
     verify();
     d.preview=(await d.src.preview?.(d.token))??d.day??"";
     verify();
     return;
   }
   d.preview=(await load(d)).slice(0,40).join("");
 }
 for(const d of handles.values())await preview(d);
 function context(){
   verify();
   return structuredClone({initial,background:backdrop,timeline:overview,documents:Array.from(handles.values(),card),
     windows:[...windows.values()],pages:[...pages.values()]});
 }
 async function execute(a){
   if(a.op==="browse"){
     if(!Number.isSafeInteger(a.offset)||a.offset<0||typeof a.query!=="string"||Buffer.byteLength(a.query)>240)deny();
     const k=digest([a.query,a.from,a.until,a.offset]);
     if(pages.has(k))return {page:pages.get(k).page,reused:true};
     const matches=rows.filter(d=>(a.from===undefined||d.time!==null&&d.time>=a.from)&&
       (a.until===undefined||d.time!==null&&d.time<a.until)&&(!a.query||
         [d.kind,d.day,d.preview,...d.refs.map(ref=>windows.get(ref).text)].some(s=>s?.includes(a.query))));
     const batch=matches.slice(a.offset,a.offset+3).map(register);
     for(const d of batch)await preview(d);
     const page="p"+pages.size;
     pages.set(k,{page,query:a.query,handles:batch.map(d=>d.handle),total:matches.length,
       next:a.offset+batch.length<matches.length?a.offset+batch.length:null});
     return {page};
   }
   const d=handles.get(a.handle);
   if(!d)return {error:"not_available"};
   if(a.op==="read")return read(d,a.start);
   if(!deep||a.op!=="read_diary"||d.kind!=="diary")return {error:"not_available"};
   await load(d);
   if(d.length>3200)return {error:"use_windows"};
   const refs=[];
   for(let i=0;i<d.length;i+=600)refs.push((await read(d,i)).ref);
   return {refs};
 }
 async function dispatch(actions,admit){
   const results=[];
   for(const a of actions){
     const sizes=[handles.size,windows.size,pages.size];
     const r=await execute(a);
     if(admit(context(),[...results,r])){results.push(r);continue;}
     for(const [map,size] of [[pages,sizes[2]],[windows,sizes[1]],[handles,sizes[0]]]){
       for(const key of [...map.keys()].slice(size)){
         if(map===handles){const d=map.get(key);delete d.handle;used.delete(d.id);}
         map.delete(key);
       }
     }
     for(const d of rows)d.refs=d.refs.filter(ref=>windows.has(ref));
     results.push({error:"input_reserve"});
   }
   return results;
 }
 function checkpoint(marks){
   verify();
   const next=addCoverage(structuredClone(snapshot),handles,windows),seen=new Set();
   for(const d of handles.values()){
     if(d.refs.length)next.state.queue[d.id].complete=previousRead(next,d).next===null;
   }
   for(const {handle,status} of marks){
     const d=handles.get(handle);
     if(!d||seen.has(handle)||!["explored","browsed","deferred"].includes(status)||
       (status==="explored"&&(!d.refs.length||previousRead(next,d).next!==null)))deny();
     seen.add(handle);next.state.queue[d.id].status=status;
   }
   return next;
 }
 function source(ref){
   const w=windows.get(ref);
   if(!w||!live())return null;
   const d=handles.get(w.handle);
   return {ref,id:d.id,hash:d.hash,kind:d.kind,trust:d.trust,time:d.time,start:w.start,end:w.end};
 }
 async function validate(){
   verify();
   for(const d of used.values())if(await d.src.validate(d.token)!==true)deny();
   verify();
 }
 return {run,live,validate,checkpoint,context,source,dispatch,boundedDiary:deep,observedReading:true,
   scopeNote:(deep?historyNote:"")+" 目录 query 只匹配类别、日期和已展示片段。空词可以跨日期翻页。未读完的条目请保留为待继续。相同经历的多份记录不能当作独立佐证。",
   stats:()=>({available:rows.length,listed:handles.size,windows:windows.size}),
   dependencies:()=>Object.fromEntries(Array.from(used.values(),d=>[d.id,d.hash]))};
}
