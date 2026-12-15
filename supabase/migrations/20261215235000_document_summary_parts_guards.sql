-- Two guards the parts table needs, and the queue call that lets a book continue instead of failing.
--
-- 1. A part's row cannot claim to be finished with nothing in it, and cannot be "running" without an
--    owner and a lease. Both are the states the coordinator reads to decide whether to merge, so a
--    row that lies about either holds the book open or merges an empty summary into it.
--
-- 2. A summary that stops because it ran out of time has not failed: the parts it did not reach are
--    still there, waiting for the next claim. Finishing the job as failed would spend an attempt and,
--    past the retry budget, end a book that was never broken. `release_agent_task_job` puts the job
--    back in the queue without spending an attempt, so a long book continues and a dead run is still
--    the only thing that counts against it.
--
-- Rollback: supabase/rollbacks/20261215235000_document_summary_parts_guards_rollback.sql

begin;

alter table public.document_summary_parts
  drop constraint if exists document_summary_parts_done_has_summary,
  drop constraint if exists document_summary_parts_running_has_lease;

alter table public.document_summary_parts
  add constraint document_summary_parts_done_has_summary
    check (status <> 'done' or summary is not null),
  add constraint document_summary_parts_running_has_lease
    check (status <> 'running' or (claimed_by is not null and lease_until is not null));

create or replace function public.release_agent_task_job(
  p_job_id uuid,
  p_worker_id text,
  p_available_in_seconds integer default 5
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_delay integer := greatest(1, least(coalesce(p_available_in_seconds, 5), 300));
  v_updated integer := 0;
begin
  if coalesce(length(trim(p_worker_id)), 0) = 0 or length(p_worker_id) > 120 then
    raise exception 'invalid_worker_id' using errcode = '22023';
  end if;

  -- Only the holder releases, and only a running job: a release cannot resurrect a finished job or
  -- steal one that a reclaim already owns. The attempt is handed back because nothing was lost -
  -- the work is paused, not failed - and the job is claimable again after the delay.
  update public.agent_task_jobs as j
     set status = 'queued',
         locked_by = null,
         lease_until = null,
         attempt_count = greatest(0, j.attempt_count - 1),
         available_at = now() + make_interval(secs => v_delay),
         updated_at = now()
   where j.id = p_job_id
     and j.status = 'running'
     and j.locked_by = p_worker_id;

  get diagnostics v_updated = row_count;
  return v_updated = 1;
end;
$$;

revoke all on function public.release_agent_task_job(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.release_agent_task_job(uuid, text, integer) to service_role;

do $verify$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'document_summary_parts_done_has_summary'
  ) then
    raise exception 'document summary parts: a finished part may carry no summary';
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'document_summary_parts_running_has_lease'
  ) then
    raise exception 'document summary parts: a running part may have no owner or lease';
  end if;
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'release_agent_task_job'
  ) then
    raise exception 'agent queue: the release call is missing';
  end if;
end
$verify$;

comment on function public.release_agent_task_job(uuid, text, integer) is
  'Puts a running job back in the queue without spending an attempt, for work that paused rather than failed; service_role only.';

commit;
