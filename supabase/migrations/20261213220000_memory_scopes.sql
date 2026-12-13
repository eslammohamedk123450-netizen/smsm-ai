-- 20261213220000_memory_scopes.sql
--
-- Five memories, not one flat list.
--
-- 20261213020000 gave the account one memory: every fact, preference and task in
-- a single table, read by one lexical query. That answered "does she know me?" and
-- nothing else. It could not answer the two questions the owner asks most:
--
--   "فين وصلنا؟"        - where the project got to, and what is still open;
--   "ده كان اتصلح قبل كده" - whether this break has happened before and how it was fixed.
--
-- A fix is not a fact about a person, a company fact is not private to one account,
-- and her own character is not a memory of the conversation. Filing all of them in
-- one table with a `kind` column made them compete for the same twelve prompt slots,
-- so a greeting could push out the rule that a failed deploy is rolled back.
--
-- The five scopes and where each one lives:
--
--   الشخص        person        agent_memories, scope 'person'        private to the account
--   الكلام       conversation  agent_memories, scope 'conversation'  private to the account
--   الشغل        work          suly_work_log + suly_work_state       the project's own record
--   الشركة       company       suly_company_memory                   shared, never volunteered
--   عن نفسها     self          suly_self_memory                      shared, carried every turn
--
-- The project rules a fix produced live in suly_project_rules, and a work row names
-- the rule it produced in its own `rule` column, because the rule is what stops the
-- same break coming back a third time.
--
-- Everything here is additive and idempotent: re-running it changes nothing.

begin;

-- 1. Two scopes on the per-account store. The other three are project-wide, so they
--    live in their own tables rather than as rows that would be copied per account.
alter table public.agent_memories
  add column if not exists scope text not null default 'person';

alter table public.agent_memories drop constraint if exists agent_memories_scope_check;
alter table public.agent_memories
  add constraint agent_memories_scope_check check (scope in ('person', 'conversation'));

-- A `task` row is what was asked for and done, which is conversation, not identity.
update public.agent_memories
   set scope = 'conversation'
 where scope = 'person'
   and kind = 'task';

create index if not exists agent_memories_user_scope_idx
  on public.agent_memories (user_id, scope, status, importance desc, updated_at desc);

-- 2. الشغل: one row per thing that broke, with its cause, its fix and the rule it left.
--    The fingerprint is derived from project + title, so the same break coming back is
--    the same row with hits + 1 - that counter is the answer to "did this happen before?".
create table if not exists public.suly_work_log (
  id uuid primary key default gen_random_uuid(),
  project text not null default 'solina',
  area text,
  title text not null,
  symptom text,
  cause text,
  fix text,
  rule text,
  state text not null default 'fixed',
  commit_ref text,
  deploy_slug text,
  deploy_version integer,
  files text[],
  tags text[],
  fingerprint text not null,
  hits integer not null default 1,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint suly_work_log_state_check check (state in ('open', 'fixed', 'reverted', 'watching')),
  constraint suly_work_log_fingerprint_key unique (project, fingerprint)
);

create index if not exists suly_work_log_recent_idx
  on public.suly_work_log (project, last_seen_at desc);
create index if not exists suly_work_log_area_idx
  on public.suly_work_log (project, area, last_seen_at desc);
create index if not exists suly_work_log_open_idx
  on public.suly_work_log (project, state, last_seen_at desc) where state in ('open', 'watching');

-- Where we got to, one row per area. A work row records one break; this records the
-- state of the whole area, which is the sentence the owner actually asks for.
create table if not exists public.suly_work_state (
  project text not null default 'solina',
  area text not null,
  current_state text not null,
  open_items text[],
  updated_by text,
  updated_at timestamptz not null default now(),
  primary key (project, area)
);

-- The rules themselves, so a rule is a thing with an address rather than a sentence
-- buried in one work row.
create table if not exists public.suly_project_rules (
  id uuid primary key default gen_random_uuid(),
  project text not null default 'solina',
  slug text not null,
  rule text not null,
  why text,
  source text,
  status text not null default 'active',
  updated_at timestamptz not null default now(),
  constraint suly_project_rules_slug_key unique (project, slug),
  constraint suly_project_rules_status_check check (status in ('active', 'retired'))
);

-- 3. الشركة: company facts are the same for every account, so they are not per-account rows.
create table if not exists public.suly_company_memory (
  id uuid primary key default gen_random_uuid(),
  subject text not null,
  fact text not null,
  source text,
  importance smallint not null default 3,
  status text not null default 'active',
  updated_at timestamptz not null default now(),
  constraint suly_company_memory_key unique (subject, fact),
  constraint suly_company_memory_importance_check check (importance between 1 and 5),
  constraint suly_company_memory_status_check check (status in ('active', 'archived'))
);

-- 4. عن نفسها: her name, her character, her boundaries, what she can and cannot do today.
create table if not exists public.suly_self_memory (
  id uuid primary key default gen_random_uuid(),
  aspect text not null,
  statement text not null,
  source text,
  status text not null default 'active',
  updated_at timestamptz not null default now(),
  constraint suly_self_memory_key unique (aspect, statement),
  constraint suly_self_memory_aspect_check check (aspect in ('name', 'character', 'boundary', 'capability', 'limit')),
  constraint suly_self_memory_status_check check (status in ('active', 'archived'))
);

-- 5. Who may read the project's own record. A customer account reads its two scopes and
--    never the work log: the log names commits, deploy lanes and internal breakage.
create table if not exists public.suly_project_admins (
  project text not null default 'solina',
  user_id uuid not null,
  added_at timestamptz not null default now(),
  primary key (project, user_id)
);

insert into public.suly_project_admins (project, user_id)
values ('solina', 'f980820b-f59d-453c-9df8-2b9afc695c74')
on conflict do nothing;

-- 6. The one per-account write path, now scope-aware. Same contract as before plus the
--    scope, so a caller that predates this migration keeps working through the wrapper below.
create or replace function public.suly_memory_write(
  p_user_id uuid,
  p_content text,
  p_kind text default 'note',
  p_title text default null,
  p_surface text default null,
  p_source_ref text default null,
  p_importance integer default 3,
  p_memory_key text default null,
  p_embedding public.vector default null,
  p_scope text default 'person'
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_content text := left(btrim(coalesce(p_content, '')), 2000);
  v_kind text;
  v_scope text;
  v_key text;
  v_id uuid;
begin
  if p_user_id is null then
    raise exception 'account memory needs a user';
  end if;
  if char_length(v_content) < 3 then
    return null;
  end if;

  v_kind := case
    when p_kind in ('fact', 'preference', 'event', 'task', 'note') then p_kind
    else 'note'
  end;
  v_scope := case
    when p_scope in ('person', 'conversation') then p_scope
    else 'person'
  end;
  v_key := coalesce(nullif(btrim(p_memory_key), ''), md5(lower(v_content)));

  insert into public.agent_memories (
    user_id, memory_key, content, kind, title, surface, source_ref,
    importance, embedding, status, scope, created_at, updated_at
  ) values (
    p_user_id, v_key, v_content, v_kind, nullif(btrim(coalesce(p_title, '')), ''),
    nullif(btrim(coalesce(p_surface, '')), ''), nullif(btrim(coalesce(p_source_ref, '')), ''),
    greatest(1, least(5, coalesce(p_importance, 3))), p_embedding, 'active', v_scope, now(), now()
  )
  on conflict (user_id, memory_key) do update set
    content = excluded.content,
    kind = excluded.kind,
    scope = excluded.scope,
    title = coalesce(excluded.title, public.agent_memories.title),
    surface = coalesce(excluded.surface, public.agent_memories.surface),
    source_ref = coalesce(excluded.source_ref, public.agent_memories.source_ref),
    importance = greatest(public.agent_memories.importance, excluded.importance),
    embedding = coalesce(excluded.embedding, public.agent_memories.embedding),
    status = 'active',
    updated_at = now()
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.suly_memory_write(uuid, text, text, text, text, text, integer, text, public.vector, text) from public, anon, authenticated;
grant execute on function public.suly_memory_write(uuid, text, text, text, text, text, integer, text, public.vector, text) to service_role;

-- The pre-scope entry point keeps its exact signature and now writes the person scope,
-- so the router bundle that is live right now does not have to change to keep working.
create or replace function public.suly_account_memory_write(
  p_user_id uuid,
  p_content text,
  p_kind text default 'note',
  p_title text default null,
  p_surface text default null,
  p_source_ref text default null,
  p_importance integer default 3,
  p_memory_key text default null,
  p_embedding public.vector default null
)
returns uuid
language sql
security definer
set search_path to 'public'
as $$
  select public.suly_memory_write(
    p_user_id, p_content, p_kind, p_title, p_surface, p_source_ref,
    p_importance, p_memory_key, p_embedding, 'person'
  );
$$;

revoke all on function public.suly_account_memory_write(uuid, text, text, text, text, text, integer, text, public.vector) from public, anon, authenticated;
grant execute on function public.suly_account_memory_write(uuid, text, text, text, text, text, integer, text, public.vector) to service_role;

-- 7. The one read path for the router: the five slices, each ranked and bounded, with
--    no embedding provider required. What is included in a prompt is the router's
--    decision (company is never volunteered); what is relevant is decided here.
create or replace function public.suly_memory_context(
  p_user_id uuid,
  p_query text default null,
  p_limit integer default 12
)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  with q as (
    select lower(btrim(coalesce(p_query, ''))) as text
  ),
  person_scored as (
    select m.id, m.content, m.kind, m.title, m.surface, m.importance, m.updated_at,
      case
        when length(q.text) >= 3 and position(q.text in lower(m.content)) > 0 then 2
        when exists (
          select 1 from regexp_split_to_table(q.text, '\s+') as word
          where char_length(word) >= 3 and position(word in lower(m.content)) > 0
        ) then 1
        else 0
      end as lexical
    from public.agent_memories m, q
    where m.user_id = p_user_id
      and m.scope = 'person'
      and m.status = 'active'
      and char_length(btrim(m.content)) > 0
  ),
  person as (
    select jsonb_agg(jsonb_build_object(
      'id', id, 'content', content, 'kind', kind, 'title', title,
      'surface', surface, 'importance', importance, 'updated_at', updated_at
    ) order by lexical desc, importance desc, updated_at desc) as rows
    from (
      select * from person_scored
      where lexical > 0 or importance >= 4 or updated_at > now() - interval '45 days'
      order by lexical desc, importance desc, updated_at desc
      limit least(greatest(coalesce(p_limit, 12), 1), 40)
    ) picked
  ),
  conversation as (
    select jsonb_agg(jsonb_build_object(
      'id', id, 'content', content, 'kind', kind, 'title', title,
      'surface', surface, 'importance', importance, 'updated_at', updated_at
    ) order by updated_at desc) as rows
    from (
      select m.id, m.content, m.kind, m.title, m.surface, m.importance, m.updated_at
      from public.agent_memories m
      where m.user_id = p_user_id
        and m.scope = 'conversation'
        and m.status = 'active'
        and char_length(btrim(m.content)) > 0
      order by m.updated_at desc
      limit 8
    ) recent
  ),
  work_scored as (
    select w.*,
      case
        when length(q.text) >= 3 and (
          position(q.text in lower(coalesce(w.title, ''))) > 0
          or position(q.text in lower(coalesce(w.symptom, ''))) > 0
          or position(q.text in lower(coalesce(w.cause, ''))) > 0
          or position(q.text in lower(coalesce(w.rule, ''))) > 0
          or position(q.text in lower(coalesce(w.area, ''))) > 0
        ) then 2
        when exists (
          select 1 from regexp_split_to_table(q.text, '\s+') as word
          where char_length(word) >= 3 and (
            position(word in lower(coalesce(w.title, ''))) > 0
            or position(word in lower(coalesce(w.symptom, ''))) > 0
            or position(word in lower(coalesce(w.cause, ''))) > 0
            or position(word in lower(coalesce(w.rule, ''))) > 0
            or exists (select 1 from unnest(coalesce(w.tags, array[]::text[])) tag where position(word in lower(tag)) > 0)
          )
        ) then 1
        else 0
      end as lexical
    from public.suly_work_log w, q
    where w.project = 'solina'
  ),
  work_entries as (
    select jsonb_agg(jsonb_build_object(
      'id', id, 'area', area, 'title', title, 'symptom', symptom, 'cause', cause,
      'fix', fix, 'rule', rule, 'state', state, 'commit_ref', commit_ref,
      'deploy_slug', deploy_slug, 'deploy_version', deploy_version,
      'hits', hits, 'last_seen_at', last_seen_at
    ) order by lexical desc, (state in ('open', 'watching')) desc, last_seen_at desc) as rows
    from (
      select * from work_scored
      where lexical > 0 or state in ('open', 'watching')
      order by lexical desc, (state in ('open', 'watching')) desc, last_seen_at desc
      limit 6
    ) picked
  ),
  work_state as (
    select jsonb_agg(jsonb_build_object(
      'area', area, 'current_state', current_state, 'open_items', open_items, 'updated_at', updated_at
    ) order by updated_at desc) as rows
    from public.suly_work_state
    where project = 'solina'
  ),
  company as (
    select jsonb_agg(jsonb_build_object(
      'subject', subject, 'fact', fact, 'source', source, 'importance', importance
    ) order by importance desc, updated_at desc) as rows
    from public.suly_company_memory
    where status = 'active'
  ),
  self as (
    select jsonb_agg(jsonb_build_object('aspect', aspect, 'statement', statement) order by aspect, updated_at desc) as rows
    from public.suly_self_memory
    where status = 'active'
  )
  select jsonb_build_object(
    'person', coalesce((select rows from person), '[]'::jsonb),
    'conversation', coalesce((select rows from conversation), '[]'::jsonb),
    'work', jsonb_build_object(
      'state', coalesce((select rows from work_state), '[]'::jsonb),
      'entries', coalesce((select rows from work_entries), '[]'::jsonb)
    ),
    'company', coalesce((select rows from company), '[]'::jsonb),
    'self', coalesce((select rows from self), '[]'::jsonb)
  );
$$;

revoke all on function public.suly_memory_context(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.suly_memory_context(uuid, text, integer) to service_role;

-- 8. The write path for work: one call per fix, and the same break coming back is the
--    same row. The deploy script calls this after every deploy, so the record is written
--    by the work itself rather than by someone remembering to write it.
create or replace function public.suly_work_record(
  p_title text,
  p_area text default null,
  p_symptom text default null,
  p_cause text default null,
  p_fix text default null,
  p_rule text default null,
  p_state text default 'fixed',
  p_commit_ref text default null,
  p_deploy_slug text default null,
  p_deploy_version integer default null,
  p_files text[] default null,
  p_tags text[] default null,
  p_project text default 'solina'
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_title text := left(btrim(coalesce(p_title, '')), 300);
  v_project text := coalesce(nullif(btrim(coalesce(p_project, '')), ''), 'solina');
  v_state text;
  v_fingerprint text;
  v_id uuid;
begin
  if char_length(v_title) < 4 then
    raise exception 'a work row needs a title';
  end if;
  v_state := case when p_state in ('open', 'fixed', 'reverted', 'watching') then p_state else 'fixed' end;
  v_fingerprint := md5(lower(v_project) || '|' || lower(v_title));

  insert into public.suly_work_log (
    project, area, title, symptom, cause, fix, rule, state,
    commit_ref, deploy_slug, deploy_version, files, tags, fingerprint
  ) values (
    v_project, nullif(btrim(coalesce(p_area, '')), ''), v_title,
    nullif(btrim(coalesce(p_symptom, '')), ''), nullif(btrim(coalesce(p_cause, '')), ''),
    nullif(btrim(coalesce(p_fix, '')), ''), nullif(btrim(coalesce(p_rule, '')), ''),
    v_state, nullif(btrim(coalesce(p_commit_ref, '')), ''),
    nullif(btrim(coalesce(p_deploy_slug, '')), ''), p_deploy_version, p_files, p_tags, v_fingerprint
  )
  on conflict (project, fingerprint) do update set
    area = coalesce(excluded.area, public.suly_work_log.area),
    symptom = coalesce(excluded.symptom, public.suly_work_log.symptom),
    cause = coalesce(excluded.cause, public.suly_work_log.cause),
    fix = coalesce(excluded.fix, public.suly_work_log.fix),
    rule = coalesce(excluded.rule, public.suly_work_log.rule),
    state = excluded.state,
    commit_ref = coalesce(excluded.commit_ref, public.suly_work_log.commit_ref),
    deploy_slug = coalesce(excluded.deploy_slug, public.suly_work_log.deploy_slug),
    deploy_version = coalesce(excluded.deploy_version, public.suly_work_log.deploy_version),
    files = coalesce(excluded.files, public.suly_work_log.files),
    tags = coalesce(excluded.tags, public.suly_work_log.tags),
    hits = public.suly_work_log.hits + 1,
    last_seen_at = now(),
    updated_at = now()
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.suly_work_record(text, text, text, text, text, text, text, text, text, integer, text[], text[], text) from public, anon, authenticated;
grant execute on function public.suly_work_record(text, text, text, text, text, text, text, text, text, integer, text[], text[], text) to service_role;

create or replace function public.suly_work_state_set(
  p_area text,
  p_current_state text,
  p_open_items text[] default null,
  p_updated_by text default null,
  p_project text default 'solina'
)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if char_length(btrim(coalesce(p_area, ''))) < 2 or char_length(btrim(coalesce(p_current_state, ''))) < 4 then
    return false;
  end if;
  insert into public.suly_work_state (project, area, current_state, open_items, updated_by, updated_at)
  values (coalesce(nullif(btrim(coalesce(p_project, '')), ''), 'solina'), btrim(p_area),
          btrim(p_current_state), p_open_items, p_updated_by, now())
  on conflict (project, area) do update set
    current_state = excluded.current_state,
    open_items = excluded.open_items,
    updated_by = excluded.updated_by,
    updated_at = now();
  return true;
end;
$$;

revoke all on function public.suly_work_state_set(text, text, text[], text, text) from public, anon, authenticated;
grant execute on function public.suly_work_state_set(text, text, text[], text, text) to service_role;

-- 9. What the owner may read on his own page: his two scopes, the work log and its state.
--    Every function answers for the caller, and the work log only for a project admin.
create or replace function public.suly_memory_list_self_scoped(p_scope text default null, p_limit integer default 300)
returns table (
  id uuid,
  scope text,
  content text,
  kind text,
  title text,
  surface text,
  importance smallint,
  created_at timestamptz,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path to 'public'
as $$
  select m.id, m.scope, m.content, m.kind, m.title, m.surface, m.importance, m.created_at, m.updated_at
  from public.agent_memories m
  where m.user_id = auth.uid()
    and m.status = 'active'
    and char_length(btrim(m.content)) > 0
    and (p_scope is null or m.scope = p_scope)
  order by (m.importance >= 5) desc, m.updated_at desc
  limit least(greatest(coalesce(p_limit, 300), 1), 500);
$$;

create or replace function public.suly_work_list_self(p_limit integer default 100)
returns table (
  id uuid,
  area text,
  title text,
  symptom text,
  cause text,
  fix text,
  rule text,
  state text,
  commit_ref text,
  deploy_slug text,
  deploy_version integer,
  hits integer,
  last_seen_at timestamptz
)
language sql
stable
security definer
set search_path to 'public'
as $$
  select w.id, w.area, w.title, w.symptom, w.cause, w.fix, w.rule, w.state,
         w.commit_ref, w.deploy_slug, w.deploy_version, w.hits, w.last_seen_at
  from public.suly_work_log w
  where w.project = 'solina'
    and exists (
      select 1 from public.suly_project_admins a
      where a.project = w.project and a.user_id = auth.uid()
    )
  order by (w.state in ('open', 'watching')) desc, w.last_seen_at desc
  limit least(greatest(coalesce(p_limit, 100), 1), 300);
$$;

grant execute on function public.suly_memory_list_self_scoped(text, integer) to authenticated;
grant execute on function public.suly_work_list_self(integer) to authenticated;

-- 10. Rows only ever move through the functions above.
alter table public.suly_work_log enable row level security;
alter table public.suly_work_state enable row level security;
alter table public.suly_project_rules enable row level security;
alter table public.suly_company_memory enable row level security;
alter table public.suly_self_memory enable row level security;
alter table public.suly_project_admins enable row level security;

revoke all on public.suly_work_log, public.suly_work_state, public.suly_project_rules,
  public.suly_company_memory, public.suly_self_memory, public.suly_project_admins
  from anon, authenticated;

grant select, insert, update on public.suly_work_log, public.suly_work_state,
  public.suly_project_rules, public.suly_company_memory, public.suly_self_memory
  to service_role;
grant select on public.suly_project_admins to service_role;

comment on table public.suly_work_log is
  'الشغل: one row per break, with cause, fix and the rule it produced. Same title = same break, hits counts the returns.';
comment on table public.suly_work_state is
  'الشغل: where each area got to, in one sentence, with what is still open.';
comment on table public.suly_company_memory is
  'الشركة: company facts shared by every account. Read only when the question is about the company.';
comment on table public.suly_self_memory is
  'عن نفسها: her name, character, boundaries and what she can do today. Carried on every turn.';

commit;

insert into supabase_migrations.schema_migrations (version, name)
values ('20261213220000', 'memory_scopes')
on conflict (version) do nothing;
