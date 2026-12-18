// Reference read-only adapter. load() must return current grants and records, not stale cached rows.
export function records(load,embed){
  async function rows(ctx) {
    const data=await load(ctx);
    if(new Set(data.map(r=>r.id)).size!==data.length) throw Error('duplicate_record');
    return data.filter(r=>r.owner===ctx.owner&&r.rooms?.includes(ctx.room)&&r.read===true&&
      r.process===true&&r.active===true&&r.deleted===false&&ctx.purpose==='chat');
  }
  const header=({id,version,owner,rooms,read,process,active,deleted})=>({id,version,owner,rooms,read,process,active,deleted});
  return {
    async read(ctx,id,version){return (await rows(ctx)).find(x=>x.id===id&&x.version===version);},
    async lexical(ctx,text,terms,n){
      return (await rows(ctx)).map(r=>{
        const body=r.text.normalize('NFKC').toLowerCase();
        const score=terms.filter(t=>body.includes(t)).length+Number(body.includes(text.normalize('NFKC').toLowerCase()));
        return {...header(r),score};
      }).filter(x=>x.score).sort((a,b)=>b.score-a.score).slice(0,n);
    },
    ...(embed&&{async semantic(ctx,text,terms,n,signal){
      const vector=await embed(ctx,text,signal);
      const valid=v=>Array.isArray(v)&&v.length&&v.length<=4096&&v.every(Number.isFinite)&&Math.hypot(...v)>0;
      if(!valid(vector))throw Error('invalid_vector');
      return (await rows(ctx)).filter(r=>valid(r.vector)&&r.vector.length===vector.length).map(r=>{
        const dot=vector.reduce((s,v,i)=>s+v*r.vector[i],0);
        return {...header(r),distance:Math.max(0,1-dot/(Math.hypot(...vector)*Math.hypot(...r.vector)))};
      }).sort((a,b)=>a.distance-b.distance).slice(0,n);
    }})
  };
}
