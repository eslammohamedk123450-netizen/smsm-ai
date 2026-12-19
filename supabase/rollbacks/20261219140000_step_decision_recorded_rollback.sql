-- Rollback for 20261219140000_step_decision_recorded.sql: put back the function exactly as
-- 20261219130000 left it - it closes stranded workspaces and their orphaned children, and nothing
-- else. Steps this migration closed keep their closed_by = 'sweep' / reason = 'step_decision_recorded'
-- marker and are not reopened: reopening a step whose decision was recorded would put back the
-- impossible state it was closed for.

create or replace function public.suly_close_stranded_workspaces(
  p_minutes integer default 30
)
returns table (closed_workspaces integer, closed_steps integer, closed_ledger_rows integer, logged_failures integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_cutoff timestamptz;
  v_closed integer := 0;
  v_steps integer := 0;
  v_ledger integer := 0;
  v_logged integer := 0;
  v_orphans integer := 0;
begin
  if p_minutes is null or p_minutes < 30 then
    raise exception 'suly_close_stranded_workspaces refuses a cutoff below 30 minutes';
  end if;
  v_cutoff := now() - make_interval(mins => p_minutes);

  with picked as (
    select w.id, w.status as prior_status, w.request_id, w.user_id, w.conversation_id, w.updated_at
      from public.agent_workspaces w
     where w.completed_at is null
       and w.status in ('planning', 'executing', 'reviewing', 'retrying')
       and w.updated_at < v_cutoff
     for update skip locked
  ), closed as (
    update public.agent_workspaces w
       set status = 'failed',
           final_result = jsonb_build_object(
             'reason', 'stranded_by_sweeper',
             'prior_status', p.prior_status,
             'detail', 'no write for ' || p_minutes || ' minutes; the invocation that owned this row ended without closing it',
             'last_updated_at', p.updated_at
           ),
           completed_at = now(),
           updated_at = now()
      from picked p
     where w.id = p.id
    returning w.id, p.prior_status, p.request_id, p.user_id, p.conversation_id
  ), closed_steps as (
    update public.agent_workspace_steps s
       set status = 'failed',
           completed_at = now(),
           error_message = 'workspace closed as stranded; the invocation that owned it ended',
           result = coalesce(s.result, '{}'::jsonb) || jsonb_build_object('closed_by', 'sweep', 'reason', 'workspace_stranded')
      from closed c
     where s.workspace_id = c.id
       and s.status in ('running', 'reviewing', 'waiting_approval', 'retrying')
    returning s.id
  ), closed_ledger as (
    update public.task_ledger t
       set status = 'failed',
           completed_at = now(),
           error_message = 'workspace closed as stranded; the invocation that owned it ended'
      from closed c
     where (t.workspace_id = c.id
            or (t.workspace_id is null
                and t.conversation_id = c.conversation_id
                and t.request_id::text = c.request_id::text))
       and t.status = 'running'
    returning t.id
  ), logged as (
    insert into public.suly_turn_failures (request_id, user_id, conversation_id, step, model_identifier, reason, detail)
    select c.request_id, c.user_id, c.conversation_id, 'workspace', null, 'workspace_stranded',
           'workspace ' || c.id || ' was still ' || c.prior_status || ' with no write for ' || p_minutes || ' minutes'
      from closed c
    returning 1
  )
  select (select count(*) from closed)::integer,
         (select count(*) from closed_steps)::integer,
         (select count(*) from closed_ledger)::integer,
         (select count(*) from logged)::integer
    into v_closed, v_steps, v_ledger, v_logged;

  -- The other half: a workspace that ended and left a step reading as work in flight. Nothing is
  -- touched on a workspace that is still live, and nothing is touched that is `pending` - a pending
  -- step already reads correctly as one that never started.
  with orphaned as (
    update public.agent_workspace_steps s
       set status = 'failed',
           completed_at = now(),
           error_message = 'step closed by the sweep; the workspace it belongs to ended without reporting it',
           result = coalesce(s.result, '{}'::jsonb) || jsonb_build_object('closed_by', 'sweep', 'reason', 'step_orphaned')
      from public.agent_workspaces w
     where s.workspace_id = w.id
       and w.status in ('completed', 'failed', 'cancelled')
       and s.status in ('running', 'reviewing', 'waiting_approval', 'retrying')
       and coalesce(s.started_at, s.created_at, now()) < v_cutoff
    returning s.id
  )
  select count(*)::integer into v_orphans from orphaned;

  return query select v_closed, v_steps + v_orphans, v_ledger, v_logged;
end;
$$;

comment on function public.suly_close_stranded_workspaces(integer) is
  'Closes workspace rows whose turn died with its invocation, the children that still read as work in flight, and a step left open under a workspace that already ended. Every step it closes carries closed_by = sweep. Runs on the cron job below, not on a request.';

revoke all on function public.suly_close_stranded_workspaces(integer) from public, anon, authenticated, service_role;
grant execute on function public.suly_close_stranded_workspaces(integer) to postgres;

commit;
