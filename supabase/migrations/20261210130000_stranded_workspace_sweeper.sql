begin;

-- A workspace row is the durable record of a turn, and every terminal write the
-- turn makes is on its success path (supabase/functions/ai-router/index.ts:1174-1178).
-- A turn whose invocation is killed by the platform therefore leaves its row
-- non-terminal and nothing closes it. The only closer today runs inline in a later
-- request (index.ts:2974-2988), is scoped to that request's conversation, and
-- cannot reach a row whose conversation_id is null. A row was read at 2026-12-10
-- 02:55Z still `executing` after 25.9 hours.
--
-- This adds a closer that runs on its own clock and needs no request to arrive.
--
-- The statuses it covers are the four the turn itself can leave behind, taken from
-- the same list the request-path closer uses (supabase/functions/ai-router/agent/
-- workspace_lifecycle.ts:22, NON_TERMINAL_WORKSPACE_STATUSES). `waiting_approval`
-- is deliberately not among them: that state means a person was asked and has not
-- answered, so the row is parked, not stranded, and closing it would throw away a
-- confirmation that can arrive tomorrow.
--
-- The cutoff is thirty minutes, the same number the request-path closer uses
-- (workspace_lifecycle.ts:19). A live turn cannot hold a row untouched that long:
-- the free chain deadline is 100.5 seconds and the platform kills an invocation
-- long before thirty minutes. If a turn ever does outlive the cutoff, this closes
-- its row and the turn's own later write overwrites that row, because
-- updateWorkspace() updates by id with no status guard (index.ts:1174-1178).

create or replace function public.suly_close_stranded_workspaces(
  p_minutes integer default 30
)
returns table (closed_workspaces integer, logged_failures integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_cutoff timestamptz;
  v_closed integer := 0;
  v_logged integer := 0;
begin
  -- A caller cannot shorten the window. Thirty minutes is the floor because the
  -- row belongs to a turn that may still be alive until the platform kills it.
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
  ), logged as (
    insert into public.suly_turn_failures (request_id, user_id, conversation_id, step, model_identifier, reason, detail)
    select c.request_id, c.user_id, c.conversation_id, 'workspace', null, 'workspace_stranded',
           'workspace ' || c.id || ' was still ' || c.prior_status || ' with no write for ' || p_minutes || ' minutes'
      from closed c
    returning 1
  )
  select (select count(*) from closed)::integer, (select count(*) from logged)::integer
    into v_closed, v_logged;

  return query select v_closed, v_logged;
end;
$$;

comment on function public.suly_close_stranded_workspaces(integer) is
  'Closes workspace rows whose turn died with its invocation. Runs on the cron job below, not on a request.';

revoke all on function public.suly_close_stranded_workspaces(integer) from public, anon, authenticated, service_role;
grant execute on function public.suly_close_stranded_workspaces(integer) to postgres;

do $$
declare
  v_job_id bigint;
begin
  select jobid into v_job_id from cron.job where jobname = 'suly-stranded-workspace-sweeper' limit 1;
  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;
  -- Every ten minutes. With a thirty-minute cutoff a dead row is closed between
  -- thirty and forty minutes after its last write, and the job itself is one
  -- indexed update on a table that holds a hundred rows.
  perform cron.schedule(
    'suly-stranded-workspace-sweeper',
    '*/10 * * * *',
    'select public.suly_close_stranded_workspaces();'
  );
end;
$$;

commit;
