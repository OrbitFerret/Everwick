import {createHmac} from "node:crypto";
import {prefixCost} from "./pricing.mjs";

// Experimental. Call on a copy of a chat request after rolling
// breakpoints have been selected. Background reads never promote a prefix.
// The host must atomically persist the opaque pending ticket before any send.
export function stagedHistory(key,previous){
 if(key?.length!==32)throw Error("bad local key");
 let ticket=previous&&structuredClone(previous);
 const seal=data=>createHmac("sha256",key).update(JSON.stringify(data)).digest("hex");
 function plan({request,labels,versions,scope,now,proposal}){
   const {input,options}=request;
   if(scope?.enabled!==true||!scope.account||!scope.room||!scope.grant||scope.active!==true||
      scope.purpose!=="chat"||scope.ordinary!==true||!scope.model || !scope.rates||
      !Number.isSafeInteger(now)||
      options?.prompt_cache_options?.mode!=="implicit"||options.prompt_cache_options.ttl!=="30m"||
      labels[0]!=="bootstrap"||labels[1]!=="anchor"||labels.includes("compaction")||
      input.length!==labels.length||input.length!==versions.length)return;
   const binding=seal([scope.account,scope.room,scope.grant,scope.model,scope.route,scope.rates,scope.tools,
      scope.instructions,scope.effort,scope.referenceVersions]);
   if(!scope.route||!scope.instructions||!scope.tools||!scope.effort||
      (ticket&&ticket.binding!==binding))return;
   const marker=i=>input[i]?.content?.[0]?.prompt_cache_breakpoint;
   const clean=input.map((m,i)=>{
     if(!marker(i))return m;
     if(marker(i).ttl||marker(i).mode!=="explicit"||m.content.length!==1||
        m.content[0].type!=="input_text")throw Error("unexpected existing breakpoint");
     return {...m,content:m.content[0].text};
   });
   const indexes=input.map((_,i)=>i).filter(i=>marker(i));
   if(indexes[0]!==1||indexes.length>3)return;
   const eligible=[];
   for(let i=2;i+1<labels.length&&labels[i]==="history"&&labels[i+1]==="history";i+=2){
     if(!versions[i]||versions[i]!==versions[i+1]||clean[i].role!=="user"||
        clean[i+1].role!=="assistant"||typeof clean[i+1].content!=="string"||!clean[i+1].content.trim())return;
     if(typeof clean[i].content==="string"&&clean[i].content.trim())eligible.push(i);
   }
   if(ticket&&(now<ticket.at||ticket.pending))return;
   const active=ticket&&now<ticket.at+12*3600000;
   const at=active?ticket.index:proposal?.index;
   if(!eligible.includes(at)||at===eligible.at(-1))return;
   const fingerprint=seal([binding,clean.slice(0,at+1),versions.slice(0,at+2)]);
   if(active&&fingerprint!==ticket.fingerprint)return;
   const {input:marked,options:settings}=structuredClone({input,options});
   const set=ttl=>{
     // Prefix includes the anchor. Reuse its slot only when both rolling
     // markers are needed. Keep the default implicit tail slot.
     if(!marker(at)&&indexes.length===3)marked[1]=structuredClone(clean[1]);
     marked[at]={...clean[at],content:[{type:"input_text",text:clean[at].content,
       prompt_cache_breakpoint:{mode:"explicit",...(ttl&&{ttl})}}]};
   };
   if(active){
     set();
     return {input:marked,options:settings,phase:"read"};
   }
   if(proposal?.authorized!==true||proposal.stable!==true||proposal.expectedNetMicros<=0||
      !Number.isSafeInteger(proposal.expectedNetMicros)||!Number.isSafeInteger(proposal.headroomMicros)||
      !Number.isSafeInteger(proposal.tokens)||proposal.tokens<1024||
      proposal.headroomMicros<Math.ceil(proposal.tokens*scope.rates.long)||
      !Number.isSafeInteger(proposal.misses)||proposal.misses<1||
      prefixCost(proposal,scope.rates).savings<=0)return;
   // A replay of a prior approval cannot renew an expired checkpoint.
   if(!proposal.id||ticket?.approval===seal(proposal.id)||proposal.validUntil<=now||
      !Number.isSafeInteger(proposal.validUntil)||proposal.validUntil-now>300000)return;
   set("12h");
   ticket={binding,index:at,fingerprint,at:now,approval:seal(proposal.id),pending:true};
   return {input:marked,options:settings,phase:"write",token:seal(ticket)};
 }
 function receipt(token,usage){
   if(!ticket?.pending||token!==seal(ticket)||!Number.isSafeInteger(usage?.cacheWrite12h)||
      usage.cacheWrite12h<=0||!Number.isSafeInteger(usage.cacheWrite30m)||usage.cacheWrite30m<0||
      usage.cacheWrite12h+usage.cacheWrite30m!==usage.cacheWrite||
      !Number.isSafeInteger(usage.input)||!Number.isSafeInteger(usage.cacheRead)||
      usage.cacheRead<0||usage.cacheRead+usage.cacheWrite>usage.input)return false;
   ticket.pending=false;
   return true;
 }
 return {plan,receipt,snapshot:()=>structuredClone(ticket)};
}
