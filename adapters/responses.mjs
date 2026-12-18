import {responsesBody} from '../hearth/image-wire.mjs';
import {validRates} from '../hearth/pricing.mjs';

export function provider(settings,send=fetch){
  const {baseURL,model,effort,rates,secret,cache='implicit'}=settings;
  const url=new URL(baseURL);
  if ((url.protocol!=='https:'&&!(url.protocol==='http:'&&url.hostname==='127.0.0.1')) ||
      url.search||url.hash||url.username||url.password||!model||!effort||!validRates(rates)||
      !['implicit','rolling','layered'].includes(cache)) throw Error('provider_config');
  const base=url.href.replace(/\/$/,'');
  const post=async(path,body,signal)=>{
    if (!['/responses','/responses/input_tokens','/responses/compact'].includes(path)||
        body.model!==model || !settings.enabled || !settings.allowProcess) throw Error('provider_disabled');
    if (cache==='implicit' && body.prompt_cache_options) throw Error('unsupported_cache');
    const parts=responsesBody(body);
    const headers={...parts.headers,Accept:'application/json'};
    if (secret) headers.Authorization='Bearer '+secret;
    return send(base+path,{...parts,headers,method:'POST',redirect:'error',cache:'no-store',
      signal:AbortSignal.any([signal,AbortSignal.timeout(settings.timeoutMs??120000)])});
  };
  return {post,async respond(body,signal){
    const res=await post('/responses',body,signal);
    if(!res.ok){await res.body?.cancel();throw Error('provider_unconfirmed');}
    return res.json();
  }};
}
