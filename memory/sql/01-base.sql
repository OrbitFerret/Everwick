-- PostgreSQL 15+. Install once in a fresh Supabase project.
begin;
create schema ew_memory;
revoke all on schema ew_memory from public, anon, authenticated, service_role;
set local search_path = ew_memory, pg_catalog;

create type memory_type as enum (
  'root',
  'diary',
  'signal',
  'milestone',
  'fragment',
  'open_loop'
);

create type memory_stability as enum (
  'temporary',
  'active',
  'permanent'
);

create type memory_visibility as enum (
  'inject_always',
  'retrieve_only',
  'archive'
);

create type memory_source as enum (
  'chat',
  'notion',
  'user_note',
  'manual',
  'auto',
  'chat_candidate'
);

create type open_loop_status as enum (
  'open',
  'done',
  'cancelled'
);

create table memory_profiles (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_id uuid not null unique,
  owner_label text,
  companion_label text,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table memories (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references memory_profiles(id) on delete cascade,

  revision integer not null default 1 check (revision > 0),
  canonical_key text,
  memory_type memory_type not null,

  title text not null,
  content text not null,
  summary text,

  tags text[] not null default '{}',
  people text[] not null default '{}',
  emotion text[] not null default '{}',

  importance smallint not null default 3 check (importance between 1 and 5),
  emotional_weight smallint not null default 3 check (emotional_weight between 1 and 5),

  pinned boolean not null default false,

  stability memory_stability not null default 'active',
  visibility memory_visibility not null default 'retrieve_only',
  source memory_source not null default 'manual',

  source_url text,
  archived_reason text,
  privacy_level text not null default 'normal'
    check (privacy_level in ('normal', 'private', 'sensitive')),

  diary_date date,
  loop_status open_loop_status,
  due_at timestamptz,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_accessed_at timestamptz,
  expires_at timestamptz,

  metadata jsonb not null default '{}'::jsonb,

  constraint diary_date_required_for_diary
    check (memory_type <> 'diary' or diary_date is not null),

  constraint loop_status_required_for_open_loop
    check (memory_type <> 'open_loop' or loop_status is not null),

  constraint archived_reason_required_when_archived
    check (visibility <> 'archive' or archived_reason is not null)
);

create table memory_relations (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references memory_profiles(id) on delete cascade,

  from_memory_id uuid not null references memories(id) on delete cascade,
  to_memory_id uuid not null references memories(id) on delete cascade,
  relation_type text not null default 'related_to',

  created_at timestamptz not null default now(),

  constraint memory_relations_no_self_reference
    check (from_memory_id <> to_memory_id),
  constraint memory_relations_unique_edge
    unique (from_memory_id, to_memory_id, relation_type)
);

create table memory_versions (
  id uuid primary key default gen_random_uuid(),
  memory_id uuid not null references memories(id) on delete cascade,
  profile_id uuid not null references memory_profiles(id) on delete cascade,

  version_number integer not null,

  canonical_key text,
  memory_type memory_type not null,

  title text not null,
  content text not null,
  summary text,

  tags text[] not null default '{}',
  people text[] not null default '{}',
  emotion text[] not null default '{}',

  importance smallint not null check (importance between 1 and 5),
  emotional_weight smallint not null check (emotional_weight between 1 and 5),

  pinned boolean not null default false,

  stability memory_stability not null,
  visibility memory_visibility not null,
  source memory_source not null,

  source_url text,
  archived_reason text,
  privacy_level text not null default 'normal'
    check (privacy_level in ('normal', 'private', 'sensitive')),

  metadata jsonb not null default '{}'::jsonb,

  diary_date date, loop_status open_loop_status, due_at timestamptz, expires_at timestamptz,
  changed_reason text,
  changed_by text,

  created_at timestamptz not null default now(),

  constraint memory_versions_unique_version
    unique (memory_id, version_number)
);

create table memory_access_logs (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references memory_profiles(id) on delete cascade,
  memory_id uuid references memories(id) on delete set null,

  accessed_by text not null,
  reason text,
  retrieval_mode text,
  request_id text,
  session_id text,

  created_at timestamptz not null default now()
);

create table memory_processing_queue (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references memory_profiles(id) on delete cascade,
  memory_id uuid references memories(id) on delete cascade,

  task_type text not null,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'done', 'failed')),

  payload jsonb not null default '{}'::jsonb,
  result jsonb not null default '{}'::jsonb,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

create trigger set_memory_profiles_updated_at
before update on memory_profiles
for each row execute function set_updated_at();

create trigger set_memories_updated_at
before update on memories
for each row execute function set_updated_at();

create trigger set_memory_processing_queue_updated_at
before update on memory_processing_queue
for each row execute function set_updated_at();

create unique index memory_profiles_name_unique_idx
  on memory_profiles (name);

create unique index memories_profile_canonical_key_unique_idx
  on memories (profile_id, canonical_key)
  where canonical_key is not null;

create index memories_profile_type_idx
  on memories (profile_id, memory_type);

create index memories_profile_pinned_idx
  on memories (profile_id, pinned)
  where pinned = true;

create index memories_visibility_idx
  on memories (profile_id, visibility);

create index memories_stability_idx
  on memories (profile_id, stability);

create index memories_privacy_level_idx
  on memories (profile_id, privacy_level);

create index memories_importance_idx
  on memories (profile_id, importance desc, emotional_weight desc);

create index memories_diary_date_idx
  on memories (profile_id, diary_date desc)
  where memory_type = 'diary';

create index memories_open_loop_status_idx
  on memories (profile_id, loop_status)
  where memory_type = 'open_loop';

create index memories_tags_gin_idx
  on memories using gin (tags);

create index memories_people_gin_idx
  on memories using gin (people);

create index memories_emotion_gin_idx
  on memories using gin (emotion);

create index memories_metadata_gin_idx
  on memories using gin (metadata);

create index memory_relations_profile_idx
  on memory_relations (profile_id);

create index memory_relations_from_idx
  on memory_relations (from_memory_id);

create index memory_relations_to_idx
  on memory_relations (to_memory_id);

create index memory_versions_memory_id_idx
  on memory_versions (memory_id, version_number desc);

create index memory_access_logs_profile_created_idx
  on memory_access_logs (profile_id, created_at desc);

create index memory_access_logs_request_session_idx
  on memory_access_logs (request_id, session_id);

create index memory_processing_queue_status_idx
  on memory_processing_queue (status, created_at asc);

alter table memory_profiles enable row level security;
alter table memories enable row level security;
alter table memory_relations enable row level security;
alter table memory_versions enable row level security;
alter table memory_access_logs enable row level security;
alter table memory_processing_queue enable row level security;

revoke all on all tables in schema ew_memory from public, anon, authenticated, service_role;
revoke execute on all functions in schema ew_memory from public, anon, authenticated, service_role;
commit;
