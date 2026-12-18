import {defaults,level} from "./budget.mjs";
import {DatabaseSync} from "node:sqlite";
import {createCipheriv,createDecipheriv,createHash,randomBytes,randomUUID} from "node:crypto";
const minute=60000;
const tasks=new Set(["idle","free"]);
const social=task=>tasks.has(task);
const check=x=>{if(!x)throw Error("invalid wake state");};
const number=x=>Number.isSafeInteger(x)&&x>=0;
const digest=v=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const dateKey=now=>new Date(now).toISOString().slice(0,10);
const clamp=(n,min,max)=>Math.min(max,Math.max(min,n));
const median=values=>values.slice().sort((a,b)=>a-b)[Math.floor(values.length/2)];

// Only typed, ordered event metadata from one currently authorized dialogue.
// Never use assistant generation latency, background events or unreturned letters
// as user reply intervals. A boundary interrupts the active cluster.
export function replyRhythm(events,room,session,now){
 const gaps=[];
 let previous=0,anchor;
 for(const event of events){
   if(event.room!==room||event.session!==session)continue;
   if(!number(event.at)||event.at>now||event.at<previous)return [];
   previous=event.at;
   if(event.type==="boundary"||event.active!==true){anchor=undefined;gaps.length=0;continue;}
   if(event.type==="assistant_done")anchor=event.at;
   if(event.type==="user"){
     if(anchor!==undefined&&event.at>anchor)gaps.push(event.at-anchor);
     anchor=undefined;
   }
 }
 return gaps.slice(-7);
}

// The caller provides actual within-session response gaps only, with server
// timestamps. A schedule slot remains stable across heartbeats and restarts.
export function scheduleOpportunity(state,now,{idle=false,free=false,minGap=12*minute,
    maxGap=80*minute,period=180*minute,seed}={}){
 const skip=reason=>({reason});
 if(!state||state.ordinary!==true||!state.revision||!state.room||
   !seed||![now,minGap,maxGap,period,state.lastActivity,state.unanswered,state.lastWake,
     state.lastContact].every(number)||!minGap||minGap>maxGap||!period||
     Math.max(state.lastActivity,state.lastWake,state.lastContact)>now)return skip("invalid");
 if(state.busy!==false)return skip("chat");
 if(state.presence!=="available"||state.muted!==false)return skip("quiet");
 const gaps=state.replyGaps?.slice(-7);
 if(!Array.isArray(gaps)||gaps.some(x=>!number(x)||x===0))return skip("invalid");
 const random=label=>parseInt(digest([seed,state.room,state.revision,label]).slice(0,8),16)/2**32;
 const away=now-state.lastActivity;
 const factor=2**Math.min(state.unanswered,5);
 const nextContact=state.lastContact&&state.unanswered?state.lastContact+period*factor:0;
 if(state.unanswered>=3)return skip("wait_for_reply");
 const cooldown=state.lastWake?state.lastWake+minGap:0;
 if(now<Math.max(cooldown,nextContact))return skip("cooldown");
 // Explicitly typed dialogue state only. This function never reads chat text.
 if(idle&&state.open===true&&state.lastActor==="assistant_reply"&&!state.unanswered&&
    gaps.length>=2&&away<=maxGap&&state.lastWake<state.lastActivity){
   const gap=clamp(Math.round(median(gaps)*(3+random("idle"))),minGap,maxGap);
   if(away>=gap)return {mode:"idle",due:state.lastActivity+gap,slot:"idle:"+state.revision};
   return skip("recent");
 }
 if(!free||state.open!==true||state.lastActor==="user")return skip("closed");
 const anchor=Math.max(state.lastActivity,state.lastWake,state.lastContact);
 const delay=Math.max(minGap,Math.round(period*factor*(0.85+random(anchor)*0.3)));
 if(now-anchor<delay)return skip("recent");
 return {mode:"free",due:anchor+delay,slot:"free:"+anchor};
}

// A cache window can suppress a redundant probe. It may never create or advance
// a social opportunity, decide what to say, or grant a permission.
export function coordinate(chance,cache){
 if(chance.mode)return {wake:chance.mode,warm:false};
 return {wake:false,warm:cache?.plan==="consider"&&chance.reason==="recent"?"review_only":false};
}

// Budgets are integer microdollars.
// Active chat is checked at admission, each action and delivery.
export function openWorkerLedger(file,profile,outboxKey){
 check(profile&&Buffer.isBuffer(outboxKey)&&outboxKey.length===32);
 return ledger(file,{id:profile},outboxKey);
}
function ledger(file,owner,outboxKey){
 const key=digest(["wake-worker",owner.id]);
 const matches=s=>s.profile===owner.id;
 const db=new DatabaseSync(file);
 db.exec(`pragma busy_timeout=2000;
   create table if not exists limits(owner text,job text,day integer,month integer,revision integer,
    primary key(owner,job));
   create table if not exists notice(owner text,job text,month text,percent integer,
    primary key(owner,job,month,percent));
   create table if not exists run(
    id text primary key, owner text, job text, slot text, version text, opened integer,
    day text, lease integer, status text, cost integer, tools integer,
    unique(owner,job,slot));
   create unique index if not exists one_worker on run(owner) where status='running';
   create table if not exists contact(owner text primary key, lastWake integer,
    lastContact integer, unanswered integer, ack integer);
   create table if not exists sealed_outbox(run_id text primary key, owner text, at_ms integer, payload blob not null);
`);
 const txn=f=>{
   db.exec("begin immediate");
   try{const value=f();db.exec("commit");return value;}
   catch(e){db.exec("rollback");throw e;}
 };
 const history=()=>db.prepare("select lastWake,lastContact,unanswered,ack from contact where owner=?").get(key)??
    {lastWake:0,lastContact:0,unanswered:0,ack:0};
 function usage(task,now){
   check(tasks.has(task)&&number(now));
   const day=dateKey(now);
   return db.prepare(`select coalesce(sum(cost),0) as monthly,
     coalesce(sum(case when day=? then cost else 0 end),0) as daily,
     coalesce(sum(tools),0) as tools,
     coalesce(sum(case when day=? then tools else 0 end),0) as toolDaily,count(*) as runs from run
     where owner=? and job=? and substr(day,1,7)=?`).get(day,day,key,task,day.slice(0,7));
 }
 const limits=job=>{
   check(Object.hasOwn(defaults,job));
   const {day,month}=defaults[job];
   return db.prepare("select day,month,revision from limits where owner=? and job=?").get(key,job)??{day,month,revision:0};
 };
 const report=(job,now)=>{
   const cap=limits(job),reserved=usage(job,now);
   const month=dateKey(now).slice(0,7);
   const {spent}=db.prepare("select coalesce(sum(cost),0) as spent from run where owner=? and job=? and substr(day,1,7)=? and status not in ('running','unknown')").get(key,job,month);
   return {...cap,...reserved,spent,level:level(spent,cap.month),
     remaining:Math.max(0,Math.min(cap.day-reserved.daily,cap.month-reserved.monthly)),
     notices:db.prepare("select percent from notice where owner=? and job=? and month=? order by percent").all(key,job,month).map(x=>x.percent)};
 };
 const adjust=(job,expected,day,month)=>txn(()=>{
   const old=limits(job);
   check(old.revision===expected&&[day,month].every(number)&&day<=month&&month<=1e9);
   check(!db.prepare("select 1 from run where owner=? and job=? and status='running'").get(key,job));
   db.prepare("insert into limits values(?,?,?,?,?) on conflict(owner,job) do update set day=excluded.day,month=excluded.month,revision=excluded.revision")
     .run(key,job,day,month,expected+1);
   return limits(job);
 });
 function begin(task,slot,now,state,policy){
   return txn(()=>{
     check(tasks.has(task)&&number(now));
     if(!["free","idle"].includes(task))return;
     if(db.prepare("select 1 from run where owner=? and status='queued'").get(key))return;
     if(!slot)return;
     if(!matches(state)||policy?.enabled!==true||!policy.revision||state.busy!==false||!state.revision||
        state.ordinary!==true||!state.room)return;
     if(db.prepare("select 1 from run where owner=? and job=? and status='unknown'").get(key,task))return;
     const h=history();
     const chance=social(task)?scheduleOpportunity({...state,...h},now,policy):null;
     if(chance&&(!chance.mode||chance.slot!==slot||(task!=="wake"&&(chance.mode!==task||policy.mode!==task))))return;
     if(!chance)return;
     const {reserve,toolReserve,toolDay,toolMonth}=policy;
     const {day,month}=Object.hasOwn(defaults,task)?limits(task):policy;
     check([reserve,day,month,toolReserve,toolDay,toolMonth].every(number)&&reserve>0&&toolReserve<=reserve);
     const sum=usage(task,now);
     if(sum.daily+reserve>day||sum.monthly+reserve>month||sum.toolDaily+toolReserve>toolDay||sum.tools+toolReserve>toolMonth)return;
     const id=randomUUID(),version=digest([state.room,state.revision,state.lastActivity,policy.revision]);
     const lease=now+5*minute;
     const result=db.prepare(`insert into run values(?,?,?,?,?,?,?,?,'running',?,?)
       on conflict do nothing`).run(id,key,task,digest(slot),version,now,dateKey(now),lease,reserve,toolReserve);
     if(!result.changes)return;
     if(chance)db.prepare("insert into contact values(?,?,?,?,?) on conflict(owner) do update set lastWake=excluded.lastWake")
       .run(key,now,h.lastContact,h.unanswered,h.ack);
     return {id,mode:chance?.mode??task};
   });
 }
 const find=id=>db.prepare("select * from run where owner=? and id=? and status='running'").get(key,id);
 const current=(row,now,s,p)=>!!row&&number(now)&&now>=row.opened&&now<row.lease&&dateKey(now)===row.day&&
   matches(s)&&s.busy===false&&s.ordinary===true&&p.enabled===true&&
   row.version===digest([s.room,s.revision,s.lastActivity,p.revision])&&
   ((!social(row.job)&&row.job!=="warm")||s.presence==="available"&&s.muted===false&&s.open===true);
 function finish(id,now,state,policy,{cost,tools,action,body,uncertain=false,binding}){
   return txn(()=>{
     const row=find(id);
     check(row&&number(now)&&now>=row.opened);
     const known=!uncertain&&number(cost)&&number(tools)&&cost<=row.cost&&tools<=row.tools&&tools<=cost;
     let status=known?(current(row,now,state,policy)?"silent":"suppressed"):"unknown";
     if(status==="silent"&&["note","letter"].includes(action)&&policy[action]===true&&
        typeof body==="string"&&body.trim()&&Buffer.byteLength(body)<=65536&&binding?.version){
       const iv=randomBytes(12);
       const cipher=createCipheriv("aes-256-gcm",outboxKey,iv);
       cipher.setAAD(Buffer.from(JSON.stringify([id,key,now])));
       const data=cipher.update(JSON.stringify({action,body,binding}),"utf8");
       const encrypted=Buffer.concat([iv,data,cipher.final(),cipher.getAuthTag()]);
       db.prepare("insert into sealed_outbox values(?,?,?,?)").run(id,key,now,encrypted);
       status="queued";
     }
     // Unknown provider outcomes retain the reservation until reconciliation.
     db.prepare("update run set status=?,cost=?,tools=? where id=?")
       .run(status,known?cost:Math.max(row.cost,number(cost)?cost:0),known?tools:Math.max(row.tools,number(tools)?tools:0),id);
     if(known&&Object.hasOwn(defaults,row.job)){
       const state=report(row.job,row.opened);
       for(const percent of [70,80])if(state.month>0&&state.spent*100>=state.month*percent)
         db.prepare("insert or ignore into notice values(?,?,?,?)").run(key,row.job,row.day.slice(0,7),percent);
     }
     return status;
   });
 }
 function pending(){
   return db.prepare("select s.* from sealed_outbox s join run r on s.run_id=r.id where s.owner=? and r.status='queued'").all(key).map(row=>{
     const b=Buffer.from(row.payload), d=createDecipheriv("aes-256-gcm",outboxKey,b.subarray(0,12));
     d.setAAD(Buffer.from(JSON.stringify([row.run_id,key,row.at_ms])));
     d.setAuthTag(b.subarray(-16));
     return {id:row.run_id,...JSON.parse(Buffer.concat([d.update(b.subarray(12,-16)),d.final()]).toString())};
   });
 }
 const settleDraft=(id,at,status)=>txn(()=>{
   check(number(at)&&["delivered","saved","suppressed"].includes(status));
   const updated=db.prepare("update run set status=? where id=? and owner=? and status='queued' and opened<=?")
     .run(status,id,key,at).changes;
   if(updated&&status==="delivered")
     db.prepare("update contact set lastContact=?,unanswered=unanswered+1 where owner=?").run(at,key);
   return updated;
 });
 return {begin,finish,history,usage,limits,report,adjust,settleDraft,pending,
   valid:(id,now,state,policy)=>current(find(id),now,state,policy),
   acknowledge:(at,now)=>{check(number(at)&&number(now)&&at<=now);
     return db.prepare("update contact set unanswered=0,ack=? where owner=? and ack<? and lastContact<?")
       .run(at,key,at,at).changes;},
   recover:now=>{check(number(now));return db.prepare("update run set status='unknown' where owner=? and status='running' and lease<=?").run(key,now).changes;},
   close:()=>db.close()};
}
