export const historyNote="目录按经历时间分布，更新日期可能只是补记。起点由你选，可以从一段旧日记或已审核的旧认识开始，跨时间漫游，也可追溯近期变化。无需联系近期，也无须补齐阅读记录。timeline 给出可浏览日期范围，starts 是轮换展示的目录项。previous 只表示以前的阅读进度，不能用于引用。日记关键词查短摘要，正文用 read。"+
  "time 为空表示事件日期未知，可不限日期浏览，不能由更新时间推断发生日期。若有 background，它只帮助理解背景，不能替代已读出处。留意最早看到的记录、事情的起源和后来加速或转折的契机之间的区别。材料有限时保留不确定性。新依据可以修订旧理解，旧手记保留当时的视角。";

function merge(ranges){
  const result=[];
  for(const [start,end] of [...ranges].sort((a,b)=>a[0]-b[0])){
    const last=result.at(-1);
    if(last&&last[1]>=start)last[1]=Math.max(last[1],end);
    else result.push([start,end]);
  }
  return result;
}
function progress(entry,length){
  const ranges=entry.ranges??[];
  const next=ranges[0]?.[0]===0?ranges[0][1]:0;
  return {read:ranges.reduce((n,[a,b])=>n+b-a,0),next:next===length?null:next};
}

// One slot per event month before filling unused slots. Separate last-offered
// from last-read so an ignored month neither vanishes nor occupies every slot.
export function timeline(rows,{state},register){
  const periods=new Map();
  for(const d of rows){
    const month=d.time===null?"undated":new Date(d.time).toISOString().slice(0,7);
    if(!periods.has(month))periods.set(month,{month,offered:0,read:0,items:[]});
    const p=periods.get(month),entry=state.queue[d.id];
    p.items.push(d);
    p.offered=Math.max(p.offered,entry.offered??0);
    p.read=Math.max(p.read,entry.lastRead??0);
  }
  const queue=d=>state.queue[d.id];
  const fair=(a,b)=>(queue(a).offered??0)-(queue(b).offered??0)||
    (queue(a).lastRead??0)-(queue(b).lastRead??0)||a.id.localeCompare(b.id);
  const months=[...periods.values()].sort((a,b)=>a.offered-b.offered||a.read-b.read||a.month.localeCompare(b.month));
  const picks=new Set();
  for(const p of months){
    p.items.sort(fair);
    if(picks.size<5)picks.add(p.items[0]);
  }
  // Keep a route into the latest change without requiring a recent starting point.
  const latest=rows.filter(d=>!queue(d).offered&&d.status==="unseen").sort((a,b)=>b.changed-a.changed||fair(a,b))[0];
  if(latest)picks.add(latest);
  for(const d of rows.slice().sort(fair)){
    if(picks.size>=6)break;
    picks.add(d);
  }
  const dates=[...periods.keys()].filter(x=>x!=="undated").sort();
  return {firstMonth:dates[0],lastMonth:dates.at(-1),months:dates.length,total:rows.length,
    undated:periods.get("undated")?.items.length??0,
    explored:rows.filter(d=>d.status==="explored").length,
    starts:[...picks].map(d=>register(d).handle)};
}

export function previousRead(snapshot,d){
  return progress(snapshot.state.queue[d.id],d.length);
}

// Offered entries, literal read coverage and explicit marks have different meanings.
// Attach only coordinates to the returned version-bound checkpoint, never prose.
export function addCoverage(checkpoint,docs,windows){
  const {cycle,queue}=checkpoint.state;
  for(const d of docs.values()){
    const entry=queue[d.id];
    if(entry?.hash!==d.hash)throw Error("coverage version");
    entry.offered=cycle;
    if(!d.refs.length)continue;
    entry.lastRead=cycle;
    entry.ranges=merge([...(entry.ranges??[]),...d.refs.map(id=>{
      const {start,end}=windows.get(id);
      return [start,end];
    })]);
  }
  return checkpoint;
}
