export const nat=x=>Number.isSafeInteger(x)&&x>=0;
export function validRates(r){
  return !!r && ['input','read','short','long','output'].every(k=>Number.isFinite(r[k])&&r[k]>=0);
}
// USD per million tokens == micro-USD per token. Do not infer a missing split for positive writes.
export function charge(u,r,tier) {
  if (!u || !validRates(r) || (tier!==undefined && tier!=='default')) return;
  const {input,output,cacheRead=0,cacheWrite,cacheWrite30m,cacheWrite12h}=u;
  if (![input,output,cacheRead].every(nat) || (u.total!==undefined&&u.total!==input+output) ||
      (u.reasoningTokens!==undefined&&(!nat(u.reasoningTokens)||u.reasoningTokens>output))) return;
  const short=cacheWrite30m??0,long=cacheWrite12h??0;
  if (![short,long].every(nat)||cacheRead+short+long>input||
      (cacheWrite!==undefined && cacheWrite!==short+long) ||
      ((short+long)>0&&(cacheWrite30m===undefined||cacheWrite12h===undefined))) return;
  if (r.requireWrites && cacheWrite===undefined && (cacheWrite30m===undefined||cacheWrite12h===undefined)) return;
  const cost=Math.ceil((input-cacheRead-short-long)*r.input+cacheRead*r.read+short*r.short+long*r.long+output*r.output);
  return nat(cost)?cost:undefined;
}
export function reserveCost(input,output,r){
  if(!validRates(r)||![input,output].every(nat)) throw Error('invalid_estimate');
  return Math.ceil(input*Math.max(r.input,r.long,r.short,r.read)+output*r.output);
}
export function prefixCost({tokens,misses,reads=0,upgrade=false},rates) {
  if(!validRates(rates)||![tokens,misses,reads].every(nat)||tokens>272000||!misses||!tokens) throw Error('invalid_cohort');
  const standard=tokens*(misses*rates.short+(reads+Number(upgrade))*rates.read);
  const extended=tokens*(rates.long+(reads+misses-1+Number(upgrade))*rates.read);
  return {standard,extended,savings:standard-extended};
}
