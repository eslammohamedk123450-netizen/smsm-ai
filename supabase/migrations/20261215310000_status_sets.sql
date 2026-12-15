-- One place that says which statuses end a job.
--
-- Measured tonight: `finish_agent_task_job` accepted only completed, failed and cancelled, so a job
-- that ended partial or duplicate was refused and stayed `running` (job 19f20c71, delivered 20:14:14,
-- still running at 20:16:30). `finalize_agent_task_usage` restates the same narrower list, so a
-- partial or duplicate job's usage is never settled either - the work is done, the bill is not.
--
-- The column keeps the authority for which statuses are valid; this table keeps the authority for
-- which of them end a job, and the functions read it instead of restating a list of their own.

create table if not exists public.suly_status_sets (
  set_name text primary key,
  statuses text[] not null,
  note text
);

insert into public.suly_status_sets (set_name, statuses, note) values
  ('agent_job_terminal', array['completed', 'failed', 'cancelled', 'partial', 'duplicate'],
   'The statuses that end an agent_task_jobs row. Must be a subset of the table check constraint, and must include every non-running status it allows.')
on conflict (set_name) do update set statuses = excluded.statuses, note = excluded.note;

create or replace function public.suly_status_set(p_set text)
returns text[]
language sql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $function$
  select s.statuses from public.suly_status_sets s where s.set_name = p_set;
$function$;

revoke all on function public.suly_status_set(text) from public;
grant execute on function public.suly_status_set(text) to service_role;

-- The guard the platform calls to end a job: it reads the set.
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
set search_path to ''
as $function$
declare
  v_updated integer;
begin
  if not (p_status = any (public.suly_status_set('agent_job_terminal'))) then
    raise exception 'invalid_terminal_status' using errcode = '22023';
  end if;

  update public.agent_task_jobs
     set status = p_status,
         result = coalesce(p_result, result),
         error_code = case when p_status in ('failed', 'cancelled') then left(p_error_code, 120) else null end,
         error_message = case when p_status in ('failed', 'cancelled') then left(p_error_message, 2000) else null end,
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
$function$;

-- Rollback: recreate finish_agent_task_job with the literal list, drop function suly_status_set(text),
--   drop table suly_status_sets.
