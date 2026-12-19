// Bind one Supabase identity to a trusted server-side principal. No management or service key.
export function supabaseMemory({url, publishableKey, owner, accessToken, authorize, request=fetch}) {
  const origin=new URL(url);
  if(origin.protocol!=='https:' || origin.origin!==url || !publishableKey || !owner ||
    typeof accessToken!=='function'||typeof authorize!=='function')throw Error('memory configuration');
  async function rpc(name,body,signal){
    const token=await accessToken();
    if(!token)throw Error('session required');
    const headers={apikey:publishableKey,authorization:'Bearer '+token,'content-type':'application/json'};
    const options={headers,redirect:'error',cache:'no-store',
      signal:AbortSignal.any([AbortSignal.timeout(10000),...(signal?[signal]:[])])};
    const user=await request(url+'/auth/v1/user',options);
    if(!user.ok||(await user.json()).id!==owner)throw Error('wrong principal');
    const response=await request(url+'/rest/v1/rpc/'+name,{...options,method:'POST',body:JSON.stringify(body)});
    if(!response.ok)throw Error('memory request failed');
    return response.json();
  }
  async function lookup(ctx,body,signal){
    if(ctx.owner!==owner||!ctx.room||await authorize({...ctx},'read-process')!==true)throw Error('room denied');
    const rows=await rpc('ew_lookup',body,signal);
    if(!Array.isArray(rows)||await authorize({...ctx},'read-process')!==true)throw Error('unavailable');
    return rows.map(r=>({owner,rooms:[ctx.room],id:r.id,version:String(r.version),text:r.body,
      title:r.title,kind:r.kind,active:true,deleted:false,read:true,process:true}));
  }
  return {
    async window(ctx,signal){
      if(ctx.owner!==owner||!ctx.room||await authorize({...ctx},'read-process')!==true)throw Error('room denied');
      const value=await rpc('ew_window',{},signal);
      if(await authorize({...ctx},'read-process')!==true)throw Error('room denied');
      return value;
    },
    async lexical(ctx,query,_terms,limit,signal){
      if(!query.trim())return [];
      return (await lookup(ctx,{p_query:query},signal)).slice(0,limit).map(({text,...hit})=>hit);
    },
    async read(ctx,id,version,signal){
      if(!id||!Number.isSafeInteger(Number(version)))throw Error('invalid reference');
      return (await lookup(ctx,{p_id:id,p_version:Number(version)},signal))[0]??null;
    },
    async submit(ctx,proposal,signal){
      if(ctx.owner!==owner||!ctx.room||await authorize({...ctx},'submit')!==true)throw Error('submit denied');
      return rpc('ew_submit',proposal,signal);
    }
  };
}
