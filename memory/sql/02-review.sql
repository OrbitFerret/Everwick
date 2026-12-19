-- Run as project owner after 01. The public API has no approval function.
begin;
create function ew_memory.self_id() returns uuid
language sql stable set search_path = pg_catalog, ew_memory, pg_temp as $$
  select id from memory_profiles where owner_id=auth.uid()
$$;

create function ew_memory.stage(p_owner uuid,p_key text,p_type text,p_title text,p_text text,p_reason text,
  p_privacy text default 'private',p_source text default 'chat_candidate',p_url text default null,p_day date default null)
returns jsonb language plpgsql set search_path = pg_catalog, ew_memory, pg_temp as $$
declare pid uuid:=(select id from memory_profiles where owner_id=p_owner); m memories;
begin
  if pid is null or p_type is null or p_type not in ('signal','fragment','open_loop','diary')
    or p_privacy is null or p_privacy not in ('normal','private')
    or p_key is null or p_key !~ '^[a-z0-9._-]{1,96}$'
    or coalesce(length(trim(p_title)),0) not between 1 and 160
    or coalesce(length(trim(p_text)),0) not between 1 and 2000
    or coalesce(length(trim(p_reason)),0) not between 1 and 500
    or (p_type='diary' and (p_source is distinct from 'notion' or p_day is null
      or length(p_text)>360 or p_url is null or p_url !~ '^https://(www[.])?notion[.]so/[^?# ]+$'))
    or (p_type<>'diary' and (p_url is not null or p_day is not null))
    then raise exception 'invalid submission'; end if;
  insert into memories(profile_id,canonical_key,memory_type,title,content,summary,privacy_level,source,
    source_url,diary_date,loop_status,metadata)
  values(pid,'proposal.'||p_key,p_type::memory_type,p_title,p_text,
    case when p_type='diary' then p_text end,p_privacy,p_source::memory_source,p_url,p_day,
    case when p_type='open_loop' then 'open'::open_loop_status end,
    jsonb_build_object('status','candidate','needs_review',true,'candidate_reason',p_reason,
      'created_via','stage','review_decision',null))
  on conflict (profile_id,canonical_key) where canonical_key is not null do nothing returning * into m;
  if not found then
    select * into strict m from memories where profile_id=pid and canonical_key='proposal.'||p_key;
    if row(m.memory_type::text,m.title,m.content,m.metadata->>'candidate_reason',m.privacy_level,
      m.source::text,m.source_url,m.diary_date) is distinct from
      row(p_type,p_title,p_text,p_reason,p_privacy,p_source,p_url,p_day)
      then raise exception 'key conflict'; end if;
  end if;
  return jsonb_build_object('id',m.id,'version',m.revision,'status',m.metadata->>'status');
end $$;

create function public.ew_submit(p_key text,p_type text,p_title text,p_text text,p_reason text,
  p_privacy text default 'private',p_source text default 'chat_candidate',p_url text default null,p_day date default null)
returns jsonb language sql security definer set search_path = pg_catalog, ew_memory, pg_temp as $$
 select ew_memory.stage(auth.uid(),p_key,p_type,p_title,p_text,p_reason,p_privacy,p_source,p_url,p_day)
$$;

-- A diary index records a pointer, never a fact proposal. A retry with the same version is idempotent.
create function ew_memory.register_diary(p_owner uuid,p_day date,p_title text,p_summary text,p_url text,
  p_edited timestamptz,p_privacy text default 'private')
returns uuid language plpgsql set search_path = pg_catalog, ew_memory, pg_temp as $$
declare pid uuid:=(select id from memory_profiles where owner_id=p_owner); k text; m memories;
begin
 if pid is null or p_day is null or p_edited is null or p_url is null or
    p_url !~ '^https://(www[.])?notion[.]so/([a-zA-Z0-9_-]+-)?[0-9a-f]{32}$' or
    coalesce(length(trim(p_title)),0) not between 1 and 160 or length(p_summary)>360 or
    p_privacy is null or p_privacy not in ('normal','private') then raise exception 'invalid diary'; end if;
 k:='diary.'||right(p_url,32);
 insert into memories(profile_id,canonical_key,memory_type,title,content,summary,diary_date,
   source,source_url,privacy_level,metadata)
 values(pid,k,'diary',p_title,coalesce(p_summary,''),p_summary,p_day,'notion',p_url,p_privacy,
   jsonb_build_object('status','indexed','source_version',p_edited))
 on conflict (profile_id,canonical_key) where canonical_key is not null do nothing returning * into m;
 if not found then
   select * into strict m from memories where profile_id=pid and canonical_key=k;
   if (m.metadata->>'source_version')::timestamptz is distinct from p_edited or
     row(m.title,m.summary,m.diary_date,m.privacy_level) is distinct from row(p_title,p_summary,p_day,p_privacy)
   then raise exception 'diary changed; review version manually'; end if;
 end if;
 return m.id;
end $$;

-- Operator only. Lock the current version; store the prior snapshot in the same transaction.
create function ew_memory.decide(p_profile uuid,p_id uuid,p_version int,p_decision text,p_note text)
returns int language plpgsql set search_path = pg_catalog, ew_memory, pg_temp as $$
declare m memories;
begin
  select * into strict m from memories where id=p_id and profile_id=p_profile for update;
  if m.revision is distinct from p_version or m.metadata->>'status' is distinct from 'candidate'
    or m.metadata->'needs_review' is distinct from 'true'::jsonb or p_decision is null
    or p_decision not in ('reviewed','archived','rejected') or coalesce(length(trim(p_note)),0)=0
    then raise exception 'invalid review or stale version'; end if;
  insert into memory_versions(memory_id,profile_id,version_number,canonical_key,memory_type,title,content,
    summary,tags,people,emotion,importance,emotional_weight,pinned,stability,visibility,source,source_url,
    archived_reason,privacy_level,metadata,diary_date,loop_status,due_at,expires_at,changed_reason,changed_by)
  values(m.id,m.profile_id,m.revision,m.canonical_key,m.memory_type,m.title,m.content,m.summary,m.tags,
    m.people,m.emotion,m.importance,m.emotional_weight,m.pinned,m.stability,m.visibility,m.source,m.source_url,
    m.archived_reason,m.privacy_level,m.metadata,m.diary_date,m.loop_status,m.due_at,m.expires_at,p_note,current_user);
  update memories set revision=revision+1,
    visibility=case when p_decision='reviewed' then 'retrieve_only' else 'archive' end::memory_visibility,
    archived_reason=case when p_decision<>'reviewed' then p_note end,
    metadata=metadata||jsonb_build_object('needs_review',false,'status',p_decision,
      'review_decision',p_decision,'reviewed_at',now(),'review_note',p_note)
    where id=m.id;
  return m.revision+1;
end $$;

-- Security definer reads are positive allowlists. Only ordinary approved records may leave.
create function public.ew_lookup(p_query text default '',p_id uuid default null,p_version int default null)
returns table(id uuid,version int,kind text,title text,body text,day date,source text,pointer text)
language sql stable security definer set search_path = pg_catalog, ew_memory, pg_temp as $$
  select m.id,m.revision,m.memory_type::text,m.title,m.content,m.diary_date,m.source::text,m.source_url
  from memories m where m.profile_id=ew_memory.self_id() and
    ((m.metadata->>'status'='reviewed' and m.metadata->'needs_review'='false'::jsonb)
      or (m.memory_type='diary' and m.metadata->>'status'='indexed'))
    and m.visibility<>'archive' and m.privacy_level='normal'
    and (m.expires_at is null or m.expires_at>now()) and (m.loop_status is null or m.loop_status='open')
    and ((p_id is not null and m.id=p_id and m.revision=p_version)
      or (p_id is null and p_version is null and length(p_query)<=128 and
       ((p_query='' and m.visibility='inject_always') or (length(trim(p_query))>0
         and strpos(lower(m.title||' '||m.content),lower(p_query))>0))))
  order by m.pinned desc,m.importance desc,m.updated_at desc,m.id limit 20
$$;
revoke execute on all functions in schema ew_memory from public, anon, authenticated, service_role;
revoke execute on function public.ew_submit,public.ew_lookup from public, anon, authenticated, service_role;
grant execute on function public.ew_submit,public.ew_lookup to authenticated;
commit;
