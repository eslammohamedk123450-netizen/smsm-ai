-- A one-off task used to close at the moment it was queued, before its run had happened: a run that
-- failed left the task marked done, out of the active list, with the person never told the work did
-- not happen. The queue comment already said it should close after the run, so this makes the code
-- match it. A failed one-off comes back once, ten minutes later; if that also fails it closes as
-- failed, and the run history keeps both attempts.
--
-- Only two functions change. Nothing is dropped, no column is added, and no other behaviour moves.

begin;

-- Queue the due task without deciding its fate. Closing belongs to the run's outcome, not the queue.
create or replace function public.suly_task_enqueue_due(p_limit integer default 5)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 5), 20));
  v_task public.user_tasks;
  v_next timestamptz;
  v_run uuid;
  v_job uuid;
  v_count integer := 0;
begin
  for v_task in
    select * from public.user_tasks
     where state = 'active' and next_run_at is not null and next_run_at <= now()
     order by next_run_at asc
     for update skip locked
     limit v_limit
  loop
    -- A one-off task has nothing to come back to, so its next run is cleared now and its state is
    -- decided by suly_task_finish_run once the run has actually finished.
    if v_task.cadence = 'once' then
      v_next := null;
    else
      v_next := public.suly_task_next_run(
        v_task.cadence, v_task.at_time, v_task.weekday, v_task.interval_hours,
        v_task.run_at, v_task.timezone, now()
      );
    end if;

    update public.user_tasks
       set next_run_at = v_next,
           run_count = run_count + 1,
           last_run_at = now(),
           last_status = 'queued',
           updated_at = now()
     where id = v_task.id;

    insert into public.user_task_runs (task_id, user_id, status)
    values (v_task.id, v_task.user_id, 'queued')
    returning id into v_run;

    insert into public.agent_task_jobs (user_id, job_type, payload, idempotency_key, priority, max_attempts)
    values (
      v_task.user_id,
      'user_task',
      jsonb_build_object(
        'user_id', v_task.user_id,
        'task_id', v_task.id,
        'run_id', v_run,
        'objective', v_task.brief
      ),
      'task-run:' || v_run::text,
      5,
      2
    )
    returning id into v_job;

    update public.user_task_runs set job_id = v_job where id = v_run;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.suly_task_enqueue_due(integer) from public, anon, authenticated;
grant execute on function public.suly_task_enqueue_due(integer) to service_role;

-- Record the run, then settle the task: a one-off closes when its run succeeded, comes back once
-- when it failed, and closes as failed after that one retry. A task the person paused or cancelled
-- keeps the state they gave it.
create or replace function public.suly_task_finish_run(
  p_run_id uuid,
  p_status text,
  p_summary text default null,
  p_error text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.user_task_runs;
  v_task public.user_tasks;
  v_status text := btrim(lower(coalesce(p_status, '')));
begin
  if v_status not in ('completed', 'failed', 'skipped') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;

  update public.user_task_runs
     set status = v_status,
         summary = left(coalesce(p_summary, ''), 4000),
         error = left(coalesce(p_error, ''), 1000),
         finished_at = now()
   where id = p_run_id
  returning * into v_run;

  if not found then
    return false;
  end if;

  select * into v_task from public.user_tasks where id = v_run.task_id;
  if not found then
    return true;
  end if;

  update public.user_tasks
     set last_status = v_status,
         last_summary = case when v_status = 'completed' then left(coalesce(p_summary, ''), 2000) else last_summary end,
         -- A one-off whose run failed comes back once, so the person is not left believing work
         -- happened that did not. The retry is ten minutes out, well inside the queue's own retry
         -- budget, and run_count counts the attempt already made.
         next_run_at = case
                         when v_task.cadence = 'once'
                          and v_status = 'failed'
                          and v_task.state = 'active'
                          and v_task.run_count <= 1
                         then now() + interval '10 minutes'
                         else v_task.next_run_at
                       end,
         state = case
                   when v_task.state <> 'active' then v_task.state
                   when v_task.cadence <> 'once' then v_task.state
                   when v_status = 'completed' or v_status = 'skipped' then 'done'
                   when v_status = 'failed' and v_task.run_count > 1 then 'done'
                   else v_task.state
                 end,
         updated_at = now()
   where id = v_task.id;

  return true;
end;
$$;

revoke all on function public.suly_task_finish_run(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.suly_task_finish_run(uuid, text, text, text) to service_role;

commit;
