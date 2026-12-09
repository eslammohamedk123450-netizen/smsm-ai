-- Rollback for 20261210030000_agent_task_failed_reminder_keeps_result.sql
--
-- Restores finish_agent_task_job exactly as 20261115011500_agent_task_global_claim_and_lease_guard.sql
-- left it: the result is kept only when the status is completed. Safe to run at any time; it changes
-- no row that already exists, only what future finishes write.

create or replace function public.finish_agent_task_job(
  p_job_id uuid,
  p_worker_id text,
  p_status text,
  p_result jsonb default null,
  p_error_code text default null,
  p_error_message text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_updated integer;
begin
  if p_status not in ('completed', 'failed', 'cancelled') then
    raise exception 'invalid_terminal_status' using errcode = '22023';
  end if;

  update public.agent_task_jobs
     set status = p_status,
         result = case when p_status = 'completed' then p_result else result end,
         error_code = case when p_status = 'completed' then null else left(p_error_code, 120) end,
         error_message = case when p_status = 'completed' then null else left(p_error_message, 2000) end,
         locked_by = null,
         lease_until = null,
         completed_at = now(),
         updated_at = now()
   where id = p_job_id
     and status = 'running'
     and locked_by = p_worker_id
     and lease_until > now();

  get diagnostics v_updated = row_count;
  return v_updated = 1;
end;
$$;

revoke all on function public.finish_agent_task_job(uuid, text, text, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.finish_agent_task_job(uuid, text, text, jsonb, text, text) to service_role;
