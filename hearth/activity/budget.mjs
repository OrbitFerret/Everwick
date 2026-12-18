export const defaults=Object.freeze({
 idle:Object.freeze({day:0,month:0,maxCalls:2,maxOutput:2000,totalOutput:2000,
   finalOutput:0,maxTools:2,maxSearches:2}),
 free:Object.freeze({day:0,month:0,maxCalls:6,maxOutput:4000,totalOutput:12000,
   finalOutput:4000,maxTools:10,maxSearches:3}),
 warm:Object.freeze({day:0,month:0})
});
export const nat=x=>Number.isSafeInteger(x)&&x>=0;
const requireValid=ok=>{if(!ok)throw Error("invalid budget");};
export function level(spend,limit){
 requireValid(nat(spend)&&nat(limit));
 return limit===0?"off":spend>=limit?"stop":spend*100>=limit*80?"80%":spend*100>=limit*70?"70%":"ok";
}
export function reservation({rates,model,maxInput,maxOutput,maxCalls,toolReserve,totalOutput=maxCalls*maxOutput,
 finalOutput=0,prefixTokens=0,dynamicTokens=maxInput-prefixTokens}){
 requireValid(!!model && !!rates&&
   [maxInput,maxOutput,maxCalls,toolReserve,totalOutput,finalOutput,dynamicTokens,prefixTokens].every(nat)&&
   maxInput&&maxInput === prefixTokens + dynamicTokens&&maxOutput&&maxCalls&&maxInput<=128000&&
   maxOutput<=4096&&maxCalls<=6&&totalOutput>=maxOutput&&totalOutput<=maxOutput*maxCalls&&
   finalOutput<=maxOutput&&toolReserve<=30000);
 // Short TTL only on the background path. Never assume a hit. Round per request.
 const coldInput=Math.ceil(maxInput*Math.max(rates.input,rates.short,rates.read));
 const warmInput=Math.ceil(prefixTokens*rates.read+dynamicTokens*Math.max(rates.input,rates.short,rates.read));
 return {coldInput,first:Math.ceil(coldInput+maxOutput*rates.output+toolReserve),perCall:coldInput+maxOutput*rates.output,total:coldInput*maxCalls+totalOutput*rates.output+toolReserve+maxCalls,
   hot:warmInput*maxCalls+totalOutput*rates.output+toolReserve};
}
export function limitsFor(mode,model,prefixTokens=0,dynamicTokens=12000,rates){
 requireValid(mode==="idle"||mode==="free");
 const d=defaults[mode];
 const p={...d,rates,mode,model,prefixTokens,dynamicTokens,maxInput:prefixTokens+dynamicTokens,
   toolReserve:d.maxSearches*10000,toolDay:d.day,toolMonth:d.month,
   maxReads:d.maxTools,maxBytes:65536,enabled:false,revision:1};
 return {...p,reserve:Math.ceil(reservation(p).total)};
}

// Context is selected before pricing and cannot change after admission.
export function contextFor(mode,choice="auto"){
 requireValid(mode==="idle"||mode==="free");
 requireValid(["auto","full","recent"].includes(choice));
 return choice==="auto"?(mode==="idle"?"full":"recent"):choice;
}
export function admission(policy,remaining){
 requireValid(nat(remaining));
 const quote=reservation(policy);
 const minimum=policy.mode==="idle"?quote.first:quote.total;
 return {quote,minimum,hold:remaining<minimum?0:Math.min(remaining,Math.ceil(quote.total))};
}

// Once first usage is known, only the second input and unspent output can
// still be charged. Never run tools if we cannot afford to use their results.
export function continuation(policy,hold,cost,used,paidTools){
 const remaining=policy.totalOutput-used;
 if(remaining<16)return "output_exhausted";
 const needed=cost+reservation(policy).coldInput+remaining*policy.rates.output+policy.toolReserve-paidTools;
 if(needed>hold)return "continuation_budget";
}

// Exact output already consumed includes reasoning.
export function nextLimit(p,calls,used,tools,searches,finish=false){
 const remaining=(p.totalOutput??p.maxOutput*p.maxCalls)-used;
 if(calls>=p.maxCalls||remaining<16)return;
 const hold=p.finalOutput??0;
 // A nearly exhausted exploration allowance must never produce a tiny
 // unusable request or borrow from the reserved final response.
 const final=finish||calls+1===p.maxCalls||remaining-hold<16||tools>=p.maxTools;
 const allowance=Math.min(p.maxOutput,remaining-(final?0:hold));
 const native=p.search===true&&p.hostedSearchConsent===true&&p.publicOnly===true&&!p.prefixTokens&&
   (p.mode==="idle"||!final);
 return {final,max_output_tokens:allowance,
   max_tool_calls:native?Math.max(0,Math.min(p.maxTools-tools,p.maxSearches-searches)):0,
   localTools:!final&&!p.publicOnly?p.maxTools-tools:0};
}
