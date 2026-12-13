-- 20261213231000_work_slice.sql
--
-- The work slice, as one function the account store calls.
--
-- suly_memory_context (the read the router makes every turn) used to carry the work
-- CTEs inline. Two lanes then owned one function: the account lane owns the account
-- store and that read, the project log owns suly_work_log and suly_work_state. Inline
-- copies drift, and the copy that drifts silently is the one that forgets the gate -
-- which is exactly how the work log was readable by any account for twenty minutes
-- tonight before 20261213230000_memory_work_scope_gate.sql closed it.
--
-- So the slice is a function of its own: public.suly_work_slice(user, query, limit).
-- The admin gate lives inside it, not in the caller, so a caller cannot forget it.
-- The account lane's suly_memory_context calls this and keeps the account scopes.
--
-- Behaviour is identical to the inline version it replaces, including the ranking and
-- the limits, so swapping the call in is not a behaviour change.

begin;

create or replace function public.suly_work_slice(
  p_user_id uuid,
  p_query text default null,
  p_limit integer default 6
)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  with admin as (
    select exists (
      select 1 from public.suly_project_admins a
      where a.project = 'solina' and a.user_id = p_user_id
    ) as ok
  ),
  q as (
    select lower(btrim(coalesce(p_query, ''))) as text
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
    from public.suly_work_log w, q, admin
    where w.project = 'solina'
      and admin.ok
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
      limit least(greatest(coalesce(p_limit, 6), 1), 20)
    ) picked
  ),
  work_state as (
    select jsonb_agg(jsonb_build_object(
      'area', area, 'current_state', current_state, 'open_items', open_items, 'updated_at', updated_at
    ) order by updated_at desc) as rows
    from public.suly_work_state, admin
    where project = 'solina'
      and admin.ok
  )
  select jsonb_build_object(
    'state', coalesce((select rows from work_state), '[]'::jsonb),
    'entries', coalesce((select rows from work_entries), '[]'::jsonb)
  );
$$;

revoke all on function public.suly_work_slice(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.suly_work_slice(uuid, text, integer) to service_role;

comment on function public.suly_work_slice(uuid, text, integer) is
  'الشغل: the work state and the matching work rows for one account. Returns empty for anyone who is not a project admin - the gate is here, not in the caller.';

commit;

insert into supabase_migrations.schema_migrations (version, name)
values ('20261213231000', 'work_slice')
on conflict (version) do nothing;
