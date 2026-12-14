-- 20261214190000_memory_feature_scope.sql
--
-- One memory per account already works: agent_memories is keyed by user_id and read by scope, so
-- the bot and the site open the same rows. What was missing is a way to say WHAT a memory is about,
-- which is a different question from who may read it. A scope answers "who may read"; a feature
-- answers "what is this about".
--
-- So this migration adds a tag, not a scope:
--
--   1. agent_memories.feature - nullable text, indexed with the status the reader already filters
--      on. Null means a memory that belongs to the whole account, which is every row written before
--      today and every row written by a caller that does not pass a feature.
--   2. suly_memory_write gains p_feature, defaulted to null, so every existing caller keeps working
--      and the pre-scope wrapper keeps its exact signature.
--   3. suly_memory_context gains p_feature and, in the two slices that read agent_memories, loads a
--      tagged row only when the turn named that same feature. The rule fails towards loading less:
--      with no feature on the turn, tagged rows do not load at all.
--
-- The scope CHECK is untouched: ('person', 'conversation') stays exactly as it is, because a feature
-- is not a permission.
--
-- Provenance, in one line: a feature's teardown deletes its rows by feature
-- (delete from agent_memories where user_id = $1 and feature = $2) and cannot touch a row it did
-- not write, because a person row carries feature = null.

begin;

alter table public.agent_memories add column if not exists feature text;

-- A feature name is a short slug ("company", "contributions", "invites"), never a sentence.
alter table public.agent_memories drop constraint if exists agent_memories_feature_check;
alter table public.agent_memories add constraint agent_memories_feature_check
  check (feature is null or (char_length(btrim(feature)) between 2 and 40 and feature ~ '^[a-z0-9_]+$'));

create index if not exists agent_memories_user_feature_idx
  on public.agent_memories (user_id, feature, status);

-- The write path, with the feature as one more argument. The old signature is dropped first: a
-- second function with a defaulted extra argument would make every 10-argument call ambiguous.
drop function if exists public.suly_memory_write(uuid, text, text, text, text, text, integer, text, public.vector, text);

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
  p_scope text default 'person',
  p_feature text default null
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
  v_feature text;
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
  -- A feature name that is not a slug is dropped rather than stored: an unreadable tag would load
  -- in no turn at all, which is worse than an untagged memory that always loads.
  v_feature := case
    when p_feature is null then null
    when btrim(p_feature) ~ '^[a-z0-9_]{2,40}$' then btrim(p_feature)
    else null
  end;
  v_key := coalesce(nullif(btrim(p_memory_key), ''), md5(lower(v_content)));

  insert into public.agent_memories (
    user_id, memory_key, content, kind, title, surface, source_ref,
    importance, embedding, status, scope, feature, created_at, updated_at
  ) values (
    p_user_id, v_key, v_content, v_kind, nullif(btrim(coalesce(p_title, '')), ''),
    nullif(btrim(coalesce(p_surface, '')), ''), nullif(btrim(coalesce(p_source_ref, '')), ''),
    greatest(1, least(5, coalesce(p_importance, 3))), p_embedding, 'active', v_scope, v_feature, now(), now()
  )
  on conflict (user_id, memory_key) do update set
    content = excluded.content,
    kind = excluded.kind,
    scope = excluded.scope,
    feature = excluded.feature,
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

revoke all on function public.suly_memory_write(uuid, text, text, text, text, text, integer, text, public.vector, text, text) from public, anon, authenticated;
grant execute on function public.suly_memory_write(uuid, text, text, text, text, text, integer, text, public.vector, text, text) to service_role;

-- The read path, with the feature as one more argument. The two slices that read agent_memories
-- load a tagged row only when the turn is in that feature; the untagged rows load as they always did.
drop function if exists public.suly_memory_context(uuid, text, integer);

create or replace function public.suly_memory_context(
  p_user_id uuid,
  p_query text default null,
  p_limit integer default 12,
  -- The feature this turn is in, or null when the turn is not in one. Null loads only the rows
  -- that belong to no feature: a turn whose feature cannot be named must load less, never more.
  p_feature text default null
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
    select m.id, m.content, m.kind, m.title, m.surface, m.importance, m.updated_at, m.feature,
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
      and (m.feature is null or (p_feature is not null and m.feature = p_feature))
  ),
  person as (
    select jsonb_agg(jsonb_build_object(
      'id', id, 'content', content, 'kind', kind, 'title', title,
      'surface', surface, 'importance', importance, 'updated_at', updated_at, 'feature', feature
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
      'surface', surface, 'importance', importance, 'updated_at', updated_at, 'feature', feature
    ) order by updated_at desc) as rows
    from (
      select m.id, m.content, m.kind, m.title, m.surface, m.importance, m.updated_at, m.feature
      from public.agent_memories m
      where m.user_id = p_user_id
        and m.scope = 'conversation'
        and m.status = 'active'
        and char_length(btrim(m.content)) > 0
        and (m.feature is null or (p_feature is not null and m.feature = p_feature))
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


revoke all on function public.suly_memory_context(uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.suly_memory_context(uuid, text, integer, text) to service_role;

commit;
