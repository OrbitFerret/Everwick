import {createHash} from "node:crypto";
import {nat} from "./budget.mjs";

// These are authenticated host operations, never query parameters from the model.
// The host supplies the exact committed conversation window or a separately
// versioned identity + recent window. Passing a smaller suffix as full is invalid.
const fingerprint=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function activitySource({describeWindow,readWindow,verifyEvidence}){
 async function describe(scope){
   const m=await describeWindow({...scope});
   if(!m||m.authorized!==true||m.process!==true||m.ordinary!==true||
      !["profile","room","revision","grant","model","effort","mode","context"].every(k=>m[k]===scope[k])||
      !m.identityVersion||!m.windowVersion||!nat(m.prefixTokens)||
      !Array.isArray(m.items)||!m.items.length||m.items.some(item=>
       !item?.version||item.active!==true||item.authorized!==true||item.process!==true||
       !/^[a-f0-9]{64}$/.test(item.sha256)))return;
   return {scope:{...scope},version:fingerprint(m),prefixTokens:m.prefixTokens};
 }
 return {
   describe,
   async load(scope,version){
     const manifest=await describeWindow({...scope});
     if(!manifest||fingerprint(manifest)!==version)return;
     const win=await readWindow({...scope},manifest.windowVersion);
     if(!win||win.identityVersion!==manifest.identityVersion||win.windowVersion!==manifest.windowVersion||
        !Array.isArray(win.input)||win.input.length!==manifest.items.length||
        win.input.some((item,i)=>fingerprint(item)!==manifest.items[i].sha256)||
        fingerprint(win.instructions)!==manifest.instructionsSha256)return;
     return {scope:{...scope},version,complete:true,instructions:win.instructions,input:win.input,
        catalog:manifest.catalog??[],prompt_cache_options:win.prompt_cache_options};
   },
   async validate(scope,version,refs){
     if((await describe(scope))?.version!==version)return false;
     return refs.length===0||await verifyEvidence({...scope},refs)===true;
   }
 };
}
