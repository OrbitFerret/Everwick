// The trusted host supplies only authorized metadata. Bodies are resolved on demand.
import {createHash} from 'node:crypto';
const keyOf=(scope,id)=>createHash('sha256').update(JSON.stringify([scope,id])).digest('hex');
export function inventory({profile,grants,list,resolve}) {
  function permit(stage,scope,revision){
    const policy=grants();
    if(policy.entries.filter(x=>x.scope===scope&&x.stage===stage&&x.profile===profile).length!==1)
      throw Error('ambiguous scope');
    const g=policy.entries.find(x=>x.scope===scope&&x.stage===stage&&x.profile===profile);
    if(policy.revision!==revision || !g || g.active!==true || g.read!==true || g.export!==true ||
       !['normal','private'].includes(g.privacy)||!g.collection||!Array.isArray(g.excluded))throw Error('denied');
    return g;
  }
  return {
    policy:{status:()=>({revision:grants().revision}),permit},
    runtime:{async start({stage,revision,scope,upper,done}){
      const check=()=>permit(stage,scope,revision);
      const g=check();
      if(stage==='light'&&!Number.isSafeInteger(g.since))throw Error('incremental start required');
      const allowed=x=>x&&x.id&&x.profile===profile&&x.collection===g.collection&&x.kind===g.kind&&
        x.privacy===g.privacy&&!g.excluded.includes(x.id)&&x.active===true&&
        (x.kind!=='memory'||(x.status==='reviewed'&&x.needsReview===false))&&
        (x.kind!=='candidate'||(x.status==='candidate'&&x.needsReview===true))&&
        (x.kind!=='diary'||x.diary===true)&&
        (stage==='deep'||(x.changed>g.since&&x.historical===false));
      const trust=['identity','root','relationship','milestones'].includes(g.kind)?'background':
        ['reflection','open_thread','journal'].includes(g.kind)?'reflection':g.kind==='candidate'?'lead':'evidence';
      const selected=new Map();
      for(const x of await list(g)){
        check();
        if(!allowed(x)||x.changed>upper)continue;
        const key=keyOf(scope,x.id);
        if(stage==='light'&&done(scope,key,x.version))continue;
        if(selected.has(key))throw Error('duplicate source');
        selected.set(key,{...x,key});
      }
      async function current(token,body){
        check();
        const x=selected.get(token);
        if(!x)throw Error('unknown source');
        const fresh=await resolve(g,x.id,x.version,body);
        check();
        if(!allowed(fresh)||fresh.id!==x.id||fresh.version!==x.version||fresh.changed!==x.changed)
          throw Error('stale source');
        return fresh;
      }
      return {
        metadataOnlyPreview:true,
        async page(){
          check();
          return {items:Array.from(selected.values(),({key,version,day,changed,kind})=>
            ({key,version,day,changed,kind,trust,token:key}))};
        },
        async preview(token){return [...((await current(token,false)).summary??'')].slice(0,96).join('')},
        async read(token){
          const {text,version,role}=await current(token,true);
          if(g.kind==='original'&&!['user','assistant'].includes(role))throw Error('invalid role');
          if(typeof text!=='string'||!text.trim())throw Error('empty source');
          return {key:token,version,text,trust,role};
        },
        async validate(token){await current(token,false);return true}
      };
    }}
  };
}
