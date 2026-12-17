-- 20261217120000_work_log_is_the_founders.sql
--
-- The work log is the founder's own record, and suly_memory_context stops handing it to every account.
--
-- Measured on 17 Dec on a brand-new account: after one turn about a project of its own, «فين وصلنا في
-- المشروع؟» was answered with «router: النسخة v282» and the deploy habit - Suly's own work, read as that
-- account's project. The door reads its memory through this function, and the work CTEs had no owner
-- condition at all.
--
-- APPLIED ON 17 DEC BY THIS LANE, and this file was reconstructed from the live database afterwards:
-- the change was published in v518 and then rolled back to the v515 tree, which took the file with it
-- while the database kept the function. The definition below is pg_get_functiondef() from the live
-- database on 17 Dec 13:00 EET - not a copy from memory, not a rewrite. That is the truth the repo has
-- to carry, because the next db push would otherwise recreate the leak.
--
-- It is recorded in supabase_migrations.schema_migrations as 20261217120000 (inserted below, marked
-- applied) so a rebuild from the repo produces the same function.
--
-- Rollback: supabase/rollbacks/20261217120000_work_log_is_the_founders_rollback.sql restores the body
-- from 20261215170000_memory_context_filter.sql, which is this function without the owner condition.

CREATE OR REPLACE FUNCTION public.suly_memory_context(p_user_id uuid, p_query text DEFAULT NULL::text, p_limit integer DEFAULT 12, p_feature text DEFAULT NULL::text, p_conversation_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      and m.loads_into_context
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
        and m.loads_into_context
        and char_length(btrim(m.content)) > 0
        -- This thread's own rows. source_ref is the conversation id the write recorded; a row with
        -- no thread, or another thread's row, is not this conversation's last turn.
        and p_conversation_id is not null
        and m.source_ref = p_conversation_id::text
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
      -- The work log is the founder's own work on the product, and it is not anybody else's
      -- project: for any other account this CTE returns nothing, so the [الشغل] section is not
      -- built at all. Measured on 17 Dec: a brand-new account asked «فين وصلنا في المشروع؟» about
      -- its own project and was answered with the router's version, the deploy log and the
      -- 2.79 second gap - this table, read as his work.
      and exists (select 1 from public.suly_admins a where a.user_id = p_user_id)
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
      -- The state half of the same slice, and the half that was measured leaking: «router: النسخة
      -- v282» and the deploy habit are suly_work_state rows. Gating only the entries left this open -
      -- the probe after the entries gate returned 4 state rows for a non-admin account.
      and exists (select 1 from public.suly_admins a where a.user_id = p_user_id)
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
$function$

-- Recorded as applied. The function above was created by this lane on 17 Dec through the database query
-- API; without this row a `db push` would treat the migration as new.
insert into supabase_migrations.schema_migrations (version, name)
values ('20261217120000', 'work_log_is_the_founders')
on conflict (version) do nothing;
