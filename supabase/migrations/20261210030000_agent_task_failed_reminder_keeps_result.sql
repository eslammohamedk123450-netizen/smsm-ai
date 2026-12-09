-- A reminder that failed must still carry its own sentence.
--
-- finish_agent_task_job kept p_result only when the status was completed, so a reminder that could
-- not fire left a row with no words at all: task history rendered a failed row with the generic
-- objective and nothing else, and the person went on believing the reminder was still coming. A
-- failure that says nothing is the worst kind, because silence reads as "on its way".
--
-- The result is now kept for reminder jobs too. Brain tasks are deliberately untouched: a failed
-- brain task still drops its partial result, so half a model answer can never be mistaken for one.
--
-- Rollback: supabase/rollbacks/20261210030000_agent_task_failed_reminder_keeps_result_rollback.sql
--
-- Not run by the agent that wrote it. It goes in the deploy batch and the owner runs it there.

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
         -- A reminder's row is what the person reads back: a failed reminder keeps the sentence
         -- that says it did not arrive. Every other job type keeps the old rule.
         result = case
                    when p_status = 'completed' then p_result
                    when job_type = 'reminder' then p_result
                    else result
                  end,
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
