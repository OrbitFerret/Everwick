// Host-owned arbiter. Only hashed identifiers and control state live here.
// Independent task accounts must not receive write access to this database.
import {DatabaseSync} from "node:sqlite";
import {createHash,randomUUID} from "node:crypto";
import {readdirSync,writeFileSync,unlinkSync,readFileSync} from "node:fs";
import {join} from "node:path";

const jobs=["idle","light","deep","free","warm"];
const digest=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const valid=x=>typeof x==="string"&&x.length>0&&x.length<512;

// Chat never waits on SQLite or an in-flight background HTTP operation.
// A marker left by a crashed Gateway requires a verified idle recovery.
export function chatFence(dir){
 const epoch=join(dir,"epoch");
 return ()=>{
   const id=randomUUID(),path=join(dir,"active-"+id);
   writeFileSync(path,"",{flag:"wx",mode:0o600});
   writeFileSync(epoch,id,{mode:0o640});
   return ()=>unlinkSync(path);
 };
}
export function coordinator({file,dir,idle,clock=Date.now}){
 const db=new DatabaseSync(file);
 db.exec(`pragma busy_timeout=1500;pragma synchronous=FULL;
 create table if not exists arbitration(
   id text primary key,job text not null,slot text unique,opportunity text unique,
   status text not null,expires integer not null);
 create unique index if not exists single_background on arbitration((1)) where status='running';`);
 const sql=s=>db.prepare(s);
 const marks=()=>{
   try{
     const entries=readdirSync(dir);
     if(entries.some(f=>f.startsWith("active-"))||idle()!==true)return;
     return entries.includes("epoch")?readFileSync(join(dir,"epoch"),"utf8"):"initial";
   }catch{return;}
 };
 const recover=()=>sql("update arbitration set status='expired_unverified' where status='running' and expires<=?").run(clock()).changes;
 const get=id=>sql("select status from arbitration where id=?").get(id)?.status;
 async function run(tasks){
   const epoch=marks();
   if(!epoch)return {status:"chat_or_unknown"};
   const list=tasks.filter(t=>jobs.includes(t.job)&&valid(t.owner)&&valid(t.slot)&&
     t.due===true&&t.authorized()===true&&t.funded()===true&&
     (!["idle","free","warm"].includes(t.job)||valid(t.window))&&
     (t.job!=="warm"||t.validated===true&&Number.isSafeInteger(t.netMicros)&&t.netMicros>0));
   list.sort((a,b)=>jobs.indexOf(a.job)-jobs.indexOf(b.job));
   const id=randomUUID();
   let task;
   db.exec("begin immediate");
   try{
     recover();
     const held=sql("select 1 from arbitration where status='expired_unverified'").get();
     for(const t of held?[]:list){
       if(sql("select 1 from arbitration where job=? and status='uncertain'").get(t.job))continue;
       const window=["idle","free","warm"].includes(t.job)?digest([t.owner,t.window]):null;
       if(sql("insert into arbitration values(?,?,?,?,'running',?) on conflict do nothing")
         .run(id,t.job,digest([t.owner,t.job,t.slot]),window,clock()+90000).changes){task=t;break;}
     }
     db.exec("commit");
   }catch(e){db.exec("rollback");throw e;}
   if(!task)return {status:"skipped"};
   const abort=new AbortController();
   const live=()=>{
     if(abort.signal.aborted)return false;
     try{
       if(epoch===marks()&&task.authorized()===true&&
         sql("update arbitration set expires=? where id=? and status='running' and expires>?")
           .run(clock()+90000,id,clock()).changes)return true;
     }catch{ /* A failed liveness check never authorizes work. */ }
     abort.abort();return false;
   };
   const ticker=setInterval(live,1000);
   let status="uncertain",result;
   try{
     if(!live()||task.funded()!==true)status="yielded";
     else {
       result=await task.execute({live,signal:abort.signal});
       if(result&&result.status&&!["running","unknown","uncertain"].includes(result.status))
         status=live()?"finished":"yielded";
     }
   }catch{ /* A timeout might already be billed. No automatic replay. */ }
   finally{
     clearInterval(ticker);
     sql("update arbitration set status=? where id=? and status='running'").run(status,id);
   }
   return {job:task.job,status:get(id),...(get(id)==="finished"&&{result})};
 }
 return {run,recover,close:()=>db.close()};
}
