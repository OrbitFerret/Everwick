-- Optional hosted-chat startup. Topic labels are configured by the operator.
begin;
create function ew_memory.window_for(p_owner uuid) returns jsonb
language sql stable set search_path = pg_catalog, ew_memory, pg_temp as $$
 with eligible as (
   select m.*,case
     when memory_type='root' and visibility='inject_always' then 'root'
     when metadata->>'section'='relationship' then 'relationship'
     when metadata->>'section'='map' then 'map'
     when memory_type='diary' then 'diary'
     when memory_type='signal' and stability='active' then 'signal'
     when memory_type='open_loop' and loop_status='open' then 'open_loop'
   end as section
   from memories m join memory_profiles p on p.id=m.profile_id
   where p.owner_id=p_owner and m.privacy_level='normal' and m.visibility<>'archive'
     and (m.expires_at is null or m.expires_at>now())
     and ((m.metadata->>'status'='reviewed' and m.metadata->'needs_review'='false'::jsonb)
       or (m.metadata->>'status'='indexed' and m.memory_type='diary'))
 ), ranked as (
   select *,row_number() over(partition by section order by
     case when section='relationship' and metadata->>'bootstrap_order' ~ '^[0-9]{1,4}$'
       then (metadata->>'bootstrap_order')::int end,
     case when section='map' then updated_at end desc,
     case when section='diary' then diary_date end desc,
     case when section='open_loop' then due_at end,
     pinned desc, importance desc, emotional_weight desc, updated_at desc,id) as n
   from eligible
 )
 select coalesce(jsonb_agg(jsonb_build_object('section',section,'title',left(title,80),
   'excerpt',left(coalesce(summary,content),170),'day',diary_date,'revision',revision)
   order by array_position(array['root','relationship','map','diary','signal','open_loop'],section),n),'[]'::jsonb)
 from ranked where n<=case section when 'root' then 4 when 'relationship' then 12
   when 'map' then 1 when 'diary' then 2 when 'signal' then 4 when 'open_loop' then 2 else 0 end
$$;
create function public.ew_window() returns jsonb language sql stable security definer
 set search_path = pg_catalog, ew_memory, pg_temp as $$select ew_memory.window_for(auth.uid())$$;
revoke execute on function ew_memory.window_for,public.ew_window from public,anon,authenticated,service_role;
grant execute on function public.ew_window to authenticated;
commit;
