-- A claimed row that a function is not going to run has to be able to leave the queue again.
--
-- The scheduler claims a batch (status running, locked_by, lease 180 s) and then decides the route.
-- When the job belongs to the worker it wakes the worker - and the row it claimed was left running
-- until its lease ran out, which blocked the whole lane: on 15 Dec at 20:49 two rows sat running
-- under the scheduler with nothing behind them, and the summary retry queued behind them at
-- available_at 18:50:18 never ran. Releasing the claim row alone does not touch these columns, so
-- the row has to be given back explicitly, and only by the worker that holds it.
create or replace function public.suly_requeue_agent_task_job(p_job_id uuid, p_claimed_by text)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_updated integer;
begin
  if p_job_id is null then
    return false;
  end if;
  update public.agent_task_jobs
     set status = 'queued',
         locked_by = null,
         lease_until = null,
         available_at = now(),
         attempt_count = greatest(0, attempt_count - 1),
         updated_at = now()
   where id = p_job_id
     and status = 'running'
     and locked_by = coalesce(nullif(btrim(p_claimed_by), ''), 'unknown');
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$function$;
