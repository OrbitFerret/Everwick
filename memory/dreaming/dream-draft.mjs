import {createCipheriv,createDecipheriv,randomBytes} from "node:crypto";

// Single private draft envelope. The caller owns a per-run key and supplies source
// access independently. No default disk path, key retrieval, or serving endpoint.
function aad(profile,stage,run,domain){
  if(!profile||!["light","deep"].includes(stage)||!run)throw Error("draft binding");
  return Buffer.from(JSON.stringify([domain,profile,stage,run]));
}
function encrypt({profile,stage,run,key},domain,payload){
  const nonce=randomBytes(12);
  const cipher=createCipheriv("aes-256-gcm",key,nonce);
  cipher.setAAD(aad(profile,stage,run,domain));
  const data=Buffer.from(JSON.stringify(payload));
  const encrypted=Buffer.concat([cipher.update(data),cipher.final()]);
  return Buffer.concat([nonce,cipher.getAuthTag(),encrypted]);
}
function decrypt(blob,{profile,stage,run,key},domain){
  const cipher=createDecipheriv("aes-256-gcm",key,blob.subarray(0,12));
  cipher.setAAD(aad(profile,stage,run,domain));
  cipher.setAuthTag(blob.subarray(12,28));
  return JSON.parse(Buffer.concat([cipher.update(blob.subarray(28)),cipher.final()]));
}
export function sealDraft(auth,dependencies,draft){
  return encrypt(auth,"dream-lab-v1",{dependencies,draft});
}
export function sealNotes(auth,payload){
  return encrypt(auth,"dream-notes-lab-v1",payload);
}
export function openNotes(blob,auth){
  return decrypt(blob,auth,"dream-notes-lab-v1");
}
// A new purpose-specific envelope. Never reopen a generation grant to display a journal.
export function sealJournal(auth,dependencies,journal){
  if(journal.kind!=="journal"||journal.status!=="journal_draft")throw Error("journal");
  const {title,body,evidence,inspirations=[]}=journal;
  return encrypt(auth,"dream-reader-v1",{dependencies,title,body,evidence,inspirations});
}
export function openJournal(blob,auth,check){
  const {dependencies,...journal}=decrypt(blob,auth,"dream-reader-v1");
  if(check(dependencies)!==true)return null;
  return journal;
}
export function sealProgress(auth,checkpoint){
  if(!["light","deep"].includes(auth.stage)||!checkpoint?.scope)throw Error("progress");
  return encrypt(auth,"dream-coverage-v1",checkpoint);
}
export function reopenProgress(blob,auth){
  if(!["light","deep"].includes(auth.stage))throw Error("progress");
  return decrypt(blob,auth,"dream-coverage-v1");
}

export function reopenDraft(blob,auth,check){
  const {dependencies,draft}=decrypt(blob,auth,"dream-lab-v1");
  return check(dependencies)===true?draft:null;
}
