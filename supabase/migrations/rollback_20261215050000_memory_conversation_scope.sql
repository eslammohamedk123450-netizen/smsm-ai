-- rollback: 20261215050000_memory_conversation_scope.sql
--
-- Puts back the four-argument function exactly as 20261214190000 left it. This migration drops and
-- recreates a function with a different signature rather than adding a table, so the undo is a
-- function body, not a drop: the router calling four arguments keeps working, and it loses the
-- conversation slice it never had before this change.
--
-- Additive and idempotent. Run it only when 20261215050000 has to come out.

begin;

drop function if exists public.suly_memory_context(uuid, text, integer, text, uuid);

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
