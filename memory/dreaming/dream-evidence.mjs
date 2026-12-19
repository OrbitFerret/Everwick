// The model labels each authored span. This code checks provenance and coverage,
// never infers truth, importance or intent from the wording.
export function reviewDraft(session,kind,draft){
  if(!["journal","candidate"].includes(kind))throw Error("kind");
  const reasons=new Set(),evidence=new Map(),inspirations=new Map(),leads=new Map();
  if(!session.live())reasons.add("stale_or_revoked");
  function render(spans,section){
    if(!Array.isArray(spans)){reasons.add("unassessed");return typeof spans==="string"?spans:"";}
    let body="";
    for(const part of spans){
      if(typeof part?.text!=="string"){reasons.add("missing_text");continue;}
      body+=part.text;
      if(!part.text.trim())continue;
      if(!Array.isArray(part.refs)){reasons.add("unassessed");continue;}
      if(part.kind==="reflection"||part.kind==="grounded_reflection"){
        const grounded=part.kind==="grounded_reflection"||part.refs.length>0;
        if(kind!=="journal"||(grounded
          ? !part.refs.length||!["supported","partial"].includes(part.support)
          : part.support!=="not_applicable"))reasons.add("invalid_reflection");
        // Legacy reflection spans may carry inspirations. Never credit them as fact support.
        for(const ref of new Set(part.refs)){
          const source=session.source(ref);
          if(!source)reasons.add("unread_or_unknown");
          else if(source.trust==="lead")reasons.add("lead_as_evidence");
          else inspirations.set(ref,source);
        }
        continue;
      }
      if(part.kind!=="fact"||part.support!=="supported")reasons.add("support_unconfirmed");
      if(!part.refs.length)reasons.add("missing_evidence");
      for(const ref of new Set(part.refs)){
        const source=session.source(ref);
        if(!source)reasons.add("unread_or_unknown");
        else if(source.trust==="lead")reasons.add("lead_as_evidence");
        else if(["reflection","background"].includes(source.trust))reasons.add("interpretation_as_evidence");
        else evidence.set(ref,source);
      }
    }
    if(section==="body"&&!body.trim())reasons.add("empty");
    return body;
  }
  const title=render(draft?.title,"title"),body=render(draft?.body,"body");
  if(draft?.leads!==undefined&&!Array.isArray(draft.leads))reasons.add("invalid_lead");
  for(const ref of Array.isArray(draft?.leads)?draft.leads:[]){
    const source=session.source(ref);
    if(source?.trust!=="lead")reasons.add("invalid_lead");
    else leads.set(ref,source);
  }
  if(kind==="candidate"&&!evidence.size)reasons.add("missing_evidence");
  return {kind,title,body,original:structuredClone(draft),reasons:[...reasons],
    status:reasons.size?"needs_verification":kind==="candidate"?"pending_review":"journal_draft",
    evidence:[...evidence.values()],inspirations:[...inspirations.values()],leads:[...leads.values()]};
}
