begin;
create table ew_memory.handoff_state(
    profile_id text primary key, revision integer not null, origin text not null,
    destination text not null, source_id text not null, source_version text not null,
    updated_at bigint not null, expires_at bigint not null, state text not null,
    snapshot text check(snapshot is null or origin='official'), unique(profile_id, revision));
    create table ew_memory.handoff_publications(
    profile_id text, origin text, source_id text, source_version text,
    primary key(profile_id,origin,source_id,source_version));
alter table ew_memory.handoff_state enable row level security;
alter table ew_memory.handoff_publications enable row level security;
revoke all on ew_memory.handoff_state, ew_memory.handoff_publications from public, anon, authenticated, service_role;
-- Optional project-local group. Provision a different non-bypass login per profile.
create role ew_handoff nologin;
create table ew_memory.bridge_bindings(
  principal name primary key, profile_id uuid not null references ew_memory.memory_profiles(id)
);
alter table ew_memory.bridge_bindings enable row level security;
revoke all on ew_memory.bridge_bindings from public, anon, authenticated, service_role;
grant usage on schema ew_memory to ew_handoff;
grant select on ew_memory.bridge_bindings to ew_handoff;
grant select,insert,update on ew_memory.handoff_state to ew_handoff;
grant select,insert on ew_memory.handoff_publications to ew_handoff;
create policy own_binding on ew_memory.bridge_bindings for select to ew_handoff using (principal=current_user);
create policy own_state on ew_memory.handoff_state to ew_handoff
 using (profile_id in (select b.profile_id::text from ew_memory.bridge_bindings b))
 with check (profile_id in (select b.profile_id::text from ew_memory.bridge_bindings b));
create policy own_publication on ew_memory.handoff_publications to ew_handoff
 using (profile_id in (select b.profile_id::text from ew_memory.bridge_bindings b))
 with check (profile_id in (select b.profile_id::text from ew_memory.bridge_bindings b));
commit;
