import {DatabaseSync} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {nat} from '../hearth/pricing.mjs';

export const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function check(x,code='invalid_request'){if(!x)throw Error(code);}
export const identifier=x=>typeof x==='string' && /^[a-zA-Z0-9_-]{1,96}$/.test(x);
export function openStorage(path,clock=Date.now){
  const db=new DatabaseSync(path);
  db.exec(`pragma busy_timeout=1500;pragma trusted_schema=off;pragma journal_mode=WAL;pragma synchronous=FULL;
    create table if not exists attempts(
      id text primary key, room text, binding text, status text, at integer, result text);
    create unique index if not exists active_room on attempts(room) where status='open';
    create table if not exists billing(
      id text primary key, attempt text, lane text, day text, held integer, paid integer, usage text);
    create index if not exists billing_period on billing(lane,day);
    create table if not exists turns(
      room text, seq integer, id text primary key, question text, answer text, at integer,
      active integer, image integer, parent text);
    create unique index if not exists live_position on turns(room,seq) where active=1;
    create table if not exists originals(id text primary key,mime text,bytes blob,hash text);
    create table if not exists state(k text primary key,value text);
    create table if not exists transfers(
      target text primary key,origin text,turn text,revision text,status text,expires integer);
    create table if not exists inbox(
      id text primary key,room text,kind text,body text,at integer);`);
  const q=s=>db.prepare(s);
  const atomic=f=>{
    db.exec('begin immediate');
    try{const r=f();check(!r?.then);db.exec('commit');return r;}
    catch(e){db.exec('rollback');throw e;}
  };
  const get=k=>JSON.parse(q('select value from state where k=?').get(k)?.value??'null');
  const set=(k,v)=>q('insert or replace into state values(?,?)').run(k,JSON.stringify(v));
  function begin(room,id,binding){
    return atomic(()=>{
      const prev=q('select * from attempts where id=?').get(id);
      if(prev){
        check(prev.binding===binding,'id_conflict');
        check(prev.status==='done','unconfirmed');
        check(q('select 1 from turns where id=? and active=1').get(id),'obsolete');
        return JSON.parse(prev.result);
      }
      check(!q("select 1 from attempts where room=? and status='open'").get(room),'busy');
      q("insert into attempts values(?,?,?,'open',?,null)").run(id,room,binding,clock());
    });
  }
  function reserve(attempt,lane,hold,budget){
    check(budget && [hold,budget.day,budget.month].every(nat) && budget.day>0 && budget.day<=budget.month,'budget');
    const id=randomUUID(),day=new Date(clock()).toISOString().slice(0,10);
    atomic(()=>{
      const spend=period=>q("select coalesce(sum(coalesce(paid,held)),0) n from billing where lane=? and day like ?").get(lane,period+'%').n;
      check(spend(day)+hold<=budget.day && spend(day.slice(0,7))+hold<=budget.month,'budget');
      q('insert into billing values(?,?,?,?,?,null,null)').run(id,attempt,lane,day,hold);
    });
    return (cost,usage)=>{
      check(nat(cost)&&cost<=hold,'unconfirmed');
      check(q('update billing set paid=?,usage=? where id=? and paid is null')
        .run(cost,JSON.stringify(usage),id).changes===1,'unconfirmed');
    };
  }
  const unknown=id=>!!q('select 1 from billing where attempt=? and paid is null').get(id);
  const fail=id=>q("update attempts set status=? where id=? and status='open'").run(unknown(id)?'unknown':'stopped',id);
  const history=room=>q('select seq,id,question,answer,at,image from turns where room=? and active=1 order by seq').all(room);
  const inbox=room=>q('select * from inbox where room=? order by at').all(room);
  function photoPage({roomId},cursor,userId,exclude){
    const rows=q(`select t.seq as sequence,t.id as userId,t.at,o.hash as version,length(o.bytes) size
      from turns t join originals o using(id) where t.room=? and t.active=1 and t.seq<?
      and (? is null or t.id=?) and t.id<>? order by t.seq desc limit 4`).all(roomId,cursor??Number.MAX_SAFE_INTEGER,userId??null,userId??null,exclude??'');
    return rows.map(r=>({...r,ordinal:0,sent:new Date(r.at)}));
  }
  function readImage(owner,room,id,ordinal){
    check(ordinal===0);
    const r=q('select mime,bytes,hash from originals join turns using(id) where id=? and room=? and active=1').get(id,room);
    if(r)check(createHash('sha256').update(r.bytes).digest('hex')===r.hash,'image_integrity');
    return r;
  }
  const current=target=>q("select * from transfers where target=?").get(target);
  function link(target){
    const t=current(target);
    if(!t||t.expires<=clock()||t.status!=='active')return null;
    const row=q('select question,answer from turns where id=? and room=? and active=1').get(t.turn,t.origin);
    return row?{...t,...row}:null;
  }
  function transfer({target,origin,id,expected,action}){
    return atomic(()=>{
      const old=current(target);
      check((old?.revision??null)===expected,'conflict');
      const revision=randomUUID();
      if(action==='publish'){
        check(origin!==target && q('select 1 from turns where room=? and id=? and active=1').get(origin,id));
        q("insert or replace into transfers values(?,?,?,?,'active',?)").run(target,origin,id,revision,clock()+86400000);
      }else{
        check(['ignore','revoke'].includes(action)&&old?.status==='active'&&old.origin===origin);
        q("update transfers set status=?,revision=? where target=?").run(action,revision,target);
      }
      return {revision};
    });
  }
  function finish({room,id,question,replace,picture,linkRevision,result,cacheKey,rolling}){
    return atomic(()=>{
      check(!unknown(id),'unconfirmed');
      const now=clock();
      const seq=q('select coalesce(max(seq),0) n from turns where room=? and active=1').get(room).n+1;
      if(replace)check(q('update turns set active=0 where room=? and seq=? and active=1 and id=?').run(room,seq-1,replace).changes===1,'conflict');
      q('insert into turns values(?,?,?,?,?,?,1,?,?)').run(room,replace?seq-1:seq,id,question,result.answer,now,+!!picture,replace??null);
      if(picture)q('insert into originals values(?,?,?,?)').run(id,picture.mime,picture.bytes,createHash('sha256').update(picture.bytes).digest('hex'));
      if(linkRevision){
        check(link(room)?.revision===linkRevision,'conflict');
        q("update transfers set status='consumed' where target=?").run(room);
      }
      if(rolling)set(cacheKey,rolling);
      check(q("update attempts set status='done',result=? where id=? and status='open'").run(JSON.stringify(result),id).changes===1);
    });
  }
  function bind(account,proof){
    atomic(()=>{
      const tag=digest([account,proof]);
      const old=get('owner');
      if(old)check(tag===old,'profile_mismatch');
      else set('owner',tag);
    });
  }
  const activity=room=>q('select t.id,t.at,a.at as sent from turns t join attempts a using(id) where t.room=? and t.active=1 order by seq').all(room);
  return {bind,activity,begin,finish,fail,get,set,reserve,unknown,history,photoPage,readImage,link,current,transfer,inbox,
    idle:()=>!q("select 1 from attempts where status='open'").get(),
    enqueue:({id,room,kind,body},revision)=>atomic(()=>{
      if(q('select 1 from inbox where id=?').get(id))return true;
      if(q("select 1 from attempts where status='open'").get()||digest(activity(room))!==revision)return false;
      q('insert into inbox values(?,?,?,?,?)').run(id,room,kind,body,clock());
      return true;
    }),
    receipt:id=>q('select lane,held,paid,usage from billing where attempt=?').all(id).map(x=>({...x,usage:JSON.parse(x.usage)})),
    unfinished:room=>q("select id,status,at from attempts where room=? and status in ('open','unknown')").all(room),
    status:id=>q('select room,status,at from attempts where id=?').get(id),
    close:()=>db.close()};
}
