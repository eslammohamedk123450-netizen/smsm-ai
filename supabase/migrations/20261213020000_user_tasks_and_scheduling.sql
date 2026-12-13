-- Tasks and scheduling: a task the person makes once, and the agent keeps coming back to.
--
-- A task is three things and nothing else: who owns it, where it stands, and when it comes back.
-- The agent does not hold a timer of its own. A due task is turned into one row in the existing
-- agent_task_jobs queue (job_type 'user_task') by suly_task_enqueue_due, which agent-task-scheduler
-- calls on every tick before it claims work. So there is one scheduler in this system, not two:
-- the queue it already runs, the lease it already renews, the retry budget it already enforces.
--
-- Nothing here is readable or writable by a signed-in client directly. RLS is on with no policies
-- and the client roles are revoked, so a stolen session cannot enumerate or edit another person's
-- tasks. The suly_task_* functions at the bottom are the only doors, and each one is scoped to
-- auth.uid() (or, for the scheduler's own functions, granted to service_role only).

begin;

create table if not exists public.user_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  brief text not null,
  state text not null default 'active',
  cadence text not null default 'manual',
  at_time time,
  weekday smallint,
  interval_hours smallint,
  run_at timestamptz,
  timezone text not null default 'Africa/Cairo',
  next_run_at timestamptz,
  last_run_at timestamptz,
  last_status text,
  last_summary text,
  run_count integer not null default 0,
  conversation_id uuid references public.suly_conversations (id) on delete set null,
  source text not null default 'chat',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_tasks_title_length check (length(btrim(title)) between 1 and 120),
  constraint user_tasks_brief_length check (length(btrim(brief)) between 1 and 8000),
  constraint user_tasks_state_check check (state in ('active', 'paused', 'done', 'cancelled')),
  constraint user_tasks_cadence_check check (cadence in ('manual', 'once', 'daily', 'weekly', 'every_hours')),
  constraint user_tasks_weekday_check check (weekday is null or weekday between 0 and 6),
  constraint user_tasks_interval_check check (interval_hours is null or interval_hours between 1 and 168),
  constraint user_tasks_last_status_check check (
    last_status is null or last_status in ('queued', 'running', 'completed', 'failed', 'skipped')
  ),
  constraint user_tasks_source_check check (source in ('chat', 'site')),
  -- A cadence without the fields it needs is a task that silently never runs, so it is refused here.
  constraint user_tasks_cadence_fields check (
    cadence = 'manual'
    or (cadence = 'once' and run_at is not null)
    or (cadence = 'daily' and at_time is not null)
    or (cadence = 'weekly' and at_time is not null and weekday is not null)
    or (cadence = 'every_hours' and interval_hours is not null)
  )
);

comment on table public.user_tasks is
  'One row per task the person made. Owner, state and schedule only; the work itself is the brief.';

create index if not exists user_tasks_due_idx
  on public.user_tasks (next_run_at)
  where state = 'active' and next_run_at is not null;

create index if not exists user_tasks_owner_idx
  on public.user_tasks (user_id, state, next_run_at);

create table if not exists public.user_task_runs (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.user_tasks (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  job_id uuid,
  status text not null default 'queued',
  summary text,
  error text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  constraint user_task_runs_status_check check (status in ('queued', 'running', 'completed', 'failed', 'skipped'))
);

comment on table public.user_task_runs is
  'One row per time the agent picked the task up: when, how it ended, and what it came back with.';

create unique index if not exists user_task_runs_job_uidx
  on public.user_task_runs (job_id)
  where job_id is not null;

create index if not exists user_task_runs_task_idx
  on public.user_task_runs (task_id, created_at desc);

create index if not exists user_task_runs_owner_idx
  on public.user_task_runs (user_id, created_at desc);

alter table public.user_tasks enable row level security;
alter table public.user_task_runs enable row level security;

revoke all on table public.user_tasks from public, anon, authenticated;
revoke all on table public.user_task_runs from public, anon, authenticated;
grant all on table public.user_tasks to service_role;
grant all on table public.user_task_runs to service_role;

-- When the task comes back next, computed in the task's own timezone.
--
-- Returns null for 'manual' (never runs by itself) and for a 'once' task: a one-off task runs once
-- and then closes itself. `p_from` is the clock to compute from, so the caller decides whether that
-- is now or the end of the run that just finished.
create or replace function public.suly_task_next_run(
  p_cadence text,
  p_at_time time,
  p_weekday smallint,
  p_interval_hours smallint,
  p_run_at timestamptz,
  p_timezone text,
  p_from timestamptz
)
returns timestamptz
language plpgsql
stable
set search_path = pg_catalog
as $$
declare
  v_tz text := coalesce(nullif(btrim(coalesce(p_timezone, '')), ''), 'Africa/Cairo');
  v_from timestamptz := coalesce(p_from, now());
  v_local timestamp;
begin
  if p_cadence = 'once' then
    return p_run_at;
  end if;

  if p_cadence = 'every_hours' then
    return v_from + make_interval(hours => coalesce(p_interval_hours, 24));
  end if;

  if p_cadence = 'daily' and p_at_time is not null then
    v_local := date_trunc('day', v_from at time zone v_tz) + p_at_time;
    if (v_local at time zone v_tz) <= v_from then
      v_local := v_local + interval '1 day';
    end if;
    return v_local at time zone v_tz;
  end if;

  if p_cadence = 'weekly' and p_at_time is not null and p_weekday is not null then
    v_local := date_trunc('day', v_from at time zone v_tz) + p_at_time;
    v_local := v_local + make_interval(days => ((p_weekday::int - extract(dow from v_local)::int) + 7) % 7);
    if (v_local at time zone v_tz) <= v_from then
      v_local := v_local + interval '7 days';
    end if;
    return v_local at time zone v_tz;
  end if;

  return null;
end;
$$;

revoke all on function public.suly_task_next_run(text, time, smallint, smallint, timestamptz, text, timestamptz) from public, anon, authenticated;
grant execute on function public.suly_task_next_run(text, time, smallint, smallint, timestamptz, text, timestamptz) to service_role;

-- ---------------------------------------------------------------------------------------------
-- The work. Everything below takes the owner explicitly, so the same body serves the signed-in
-- page (through the auth.uid() wrappers at the end) and the agent's own tools (service_role).
-- ---------------------------------------------------------------------------------------------

create or replace function public.suly_task_create_for(
  p_user_id uuid,
  p_title text,
  p_brief text,
  p_cadence text default 'manual',
  p_at_time time default null,
  p_weekday smallint default null,
  p_interval_hours smallint default null,
  p_run_at timestamptz default null,
  p_timezone text default 'Africa/Cairo',
  p_source text default 'chat'
)
returns public.user_tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cadence text := coalesce(nullif(btrim(lower(coalesce(p_cadence, ''))), ''), 'manual');
  v_tz text := coalesce(nullif(btrim(coalesce(p_timezone, '')), ''), 'Africa/Cairo');
  v_at time := case when lower(coalesce(p_cadence, '')) in ('daily', 'weekly') then p_at_time else null end;
  v_weekday smallint := case when lower(coalesce(p_cadence, '')) = 'weekly' then p_weekday else null end;
  v_interval smallint := case when lower(coalesce(p_cadence, '')) = 'every_hours' then p_interval_hours else null end;
  v_run_at timestamptz := case when lower(coalesce(p_cadence, '')) = 'once' then p_run_at else null end;
  v_row public.user_tasks;
begin
  if p_user_id is null then
    raise exception 'user_required' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_title, ''))) = 0 then
    raise exception 'title_required' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_brief, ''))) = 0 then
    raise exception 'brief_required' using errcode = '22023';
  end if;

  insert into public.user_tasks (
    user_id, title, brief, state, cadence, at_time, weekday, interval_hours, run_at,
    timezone, next_run_at, source
  )
  values (
    p_user_id,
    btrim(p_title),
    btrim(p_brief),
    'active',
    v_cadence,
    v_at,
    v_weekday,
    v_interval,
    v_run_at,
    v_tz,
    public.suly_task_next_run(v_cadence, v_at, v_weekday, v_interval, v_run_at, v_tz, now()),
    case when p_source = 'site' then 'site' else 'chat' end
  )
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.suly_task_create_for(uuid, text, text, text, time, smallint, smallint, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.suly_task_create_for(uuid, text, text, text, time, smallint, smallint, timestamptz, text, text) to service_role;

create or replace function public.suly_task_edit_for(
  p_user_id uuid,
  p_task_id uuid,
  p_title text default null,
  p_brief text default null,
  p_cadence text default null,
  p_at_time time default null,
  p_weekday smallint default null,
  p_interval_hours smallint default null,
  p_run_at timestamptz default null,
  p_timezone text default null
)
returns public.user_tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.user_tasks;
  v_cadence text;
  v_tz text;
  v_at time;
  v_weekday smallint;
  v_interval smallint;
  v_run_at timestamptz;
begin
  select * into v_row from public.user_tasks where id = p_task_id and user_id = p_user_id;
  if not found then
    raise exception 'task_not_found' using errcode = 'P0002';
  end if;

  v_cadence := coalesce(nullif(btrim(lower(coalesce(p_cadence, ''))), ''), v_row.cadence);
  v_tz := coalesce(nullif(btrim(coalesce(p_timezone, '')), ''), v_row.timezone);
  v_at := case when v_cadence in ('daily', 'weekly') then coalesce(p_at_time, v_row.at_time) else null end;
  v_weekday := case when v_cadence = 'weekly' then coalesce(p_weekday, v_row.weekday) else null end;
  v_interval := case when v_cadence = 'every_hours' then coalesce(p_interval_hours, v_row.interval_hours) else null end;
  v_run_at := case when v_cadence = 'once' then coalesce(p_run_at, v_row.run_at) else null end;

  update public.user_tasks
     set title = coalesce(nullif(btrim(coalesce(p_title, '')), ''), title),
         brief = coalesce(nullif(btrim(coalesce(p_brief, '')), ''), brief),
         cadence = v_cadence,
         at_time = v_at,
         weekday = v_weekday,
         interval_hours = v_interval,
         run_at = v_run_at,
         timezone = v_tz,
         next_run_at = case
           when state = 'active' then public.suly_task_next_run(v_cadence, v_at, v_weekday, v_interval, v_run_at, v_tz, now())
           else null
         end,
         updated_at = now()
   where id = p_task_id and user_id = p_user_id
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.suly_task_edit_for(uuid, uuid, text, text, text, time, smallint, smallint, timestamptz, text) from public, anon, authenticated;
grant execute on function public.suly_task_edit_for(uuid, uuid, text, text, text, time, smallint, smallint, timestamptz, text) to service_role;

create or replace function public.suly_task_state_for(
  p_user_id uuid,
  p_task_id uuid,
  p_state text
)
returns public.user_tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.user_tasks;
  v_state text := btrim(lower(coalesce(p_state, '')));
  v_next timestamptz;
begin
  if v_state not in ('active', 'paused', 'done', 'cancelled') then
    raise exception 'invalid_state' using errcode = '22023';
  end if;

  select * into v_row from public.user_tasks where id = p_task_id and user_id = p_user_id;
  if not found then
    raise exception 'task_not_found' using errcode = 'P0002';
  end if;

  -- Coming back to active recomputes from now, so a task paused for a week does not fire a
  -- week of missed runs at once. A one-off task whose moment has passed has nothing to come back to.
  if v_state = 'active' then
    v_next := public.suly_task_next_run(
      v_row.cadence, v_row.at_time, v_row.weekday, v_row.interval_hours, v_row.run_at, v_row.timezone, now()
    );
  else
    v_next := null;
  end if;

  update public.user_tasks
     set state = v_state,
         next_run_at = v_next,
         updated_at = now()
   where id = p_task_id and user_id = p_user_id
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.suly_task_state_for(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.suly_task_state_for(uuid, uuid, text) to service_role;

create or replace function public.suly_task_delete_for(
  p_user_id uuid,
  p_task_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  delete from public.user_tasks where id = p_task_id and user_id = p_user_id;
  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$$;

revoke all on function public.suly_task_delete_for(uuid, uuid) from public, anon, authenticated;
grant execute on function public.suly_task_delete_for(uuid, uuid) to service_role;

create or replace function public.suly_tasks_for(p_user_id uuid)
returns setof public.user_tasks
language sql
security definer
set search_path = ''
stable
as $$
  select * from public.user_tasks
   where user_id = p_user_id
   order by case state when 'active' then 0 when 'paused' then 1 when 'done' then 2 else 3 end,
            next_run_at asc nulls last,
            created_at desc;
$$;

revoke all on function public.suly_tasks_for(uuid) from public, anon, authenticated;
grant execute on function public.suly_tasks_for(uuid) to service_role;

create or replace function public.suly_task_detail_for(
  p_user_id uuid,
  p_task_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
stable
as $$
declare
  v_task public.user_tasks;
  v_runs jsonb;
begin
  select * into v_task from public.user_tasks where id = p_task_id and user_id = p_user_id;
  if not found then
    return null;
  end if;

  select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc), '[]'::jsonb)
    into v_runs
    from (
      select * from public.user_task_runs
       where task_id = p_task_id
       order by created_at desc
       limit 20
    ) r;

  return jsonb_build_object('task', to_jsonb(v_task), 'runs', v_runs);
end;
$$;

revoke all on function public.suly_task_detail_for(uuid, uuid) from public, anon, authenticated;
grant execute on function public.suly_task_detail_for(uuid, uuid) to service_role;

-- Put a task in the queue now, once. Used by "شغّلها دلوقتي" in the bot and the site.
create or replace function public.suly_task_run_now_for(
  p_user_id uuid,
  p_task_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.user_tasks;
  v_run uuid;
  v_job uuid;
begin
  select * into v_task from public.user_tasks where id = p_task_id and user_id = p_user_id;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if v_task.state in ('cancelled', 'done') then
    return jsonb_build_object('ok', false, 'code', 'closed');
  end if;

  -- One run at a time per account: the queue's own rule, checked here so the person gets an
  -- answer instead of a job that sits behind a running one.
  if exists (
    select 1 from public.agent_task_jobs j
     where j.user_id = p_user_id
       and j.status = 'running'
       and j.lease_until > now()
  ) then
    return jsonb_build_object('ok', false, 'code', 'busy');
  end if;

  insert into public.user_task_runs (task_id, user_id, status)
  values (v_task.id, p_user_id, 'queued')
  returning id into v_run;

  insert into public.agent_task_jobs (user_id, job_type, payload, idempotency_key, priority, max_attempts)
  values (
    p_user_id,
    'user_task',
    jsonb_build_object(
      'user_id', p_user_id,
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
  update public.user_tasks
     set last_run_at = now(), last_status = 'queued', run_count = run_count + 1, updated_at = now()
   where id = v_task.id;

  return jsonb_build_object('ok', true, 'job_id', v_job, 'run_id', v_run);
end;
$$;

revoke all on function public.suly_task_run_now_for(uuid, uuid) from public, anon, authenticated;
grant execute on function public.suly_task_run_now_for(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------------------------
-- The scheduler's side: turn due tasks into queue rows, then report what a run came back with.
-- ---------------------------------------------------------------------------------------------

-- Called by agent-task-scheduler on every tick, before it claims work. Returns how many tasks it
-- queued. A task is advanced exactly once per tick because its row is locked while it is updated.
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
    -- A one-off task has nothing to come back to: it closes after this run, not before it, so a
    -- failed run is still visible in its history.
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
           state = case when v_next is null then 'done' else state end,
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

-- What the worker needs for one claimed job, and the moment the run is marked as started.
create or replace function public.suly_task_begin_run(p_job_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.user_task_runs;
  v_task public.user_tasks;
begin
  select * into v_run from public.user_task_runs where job_id = p_job_id;
  if not found then
    return null;
  end if;

  if v_run.status in ('completed', 'failed', 'skipped') then
    return null;
  end if;

  select * into v_task from public.user_tasks where id = v_run.task_id;
  if not found then
    return null;
  end if;

  update public.user_task_runs
     set status = 'running',
         started_at = coalesce(started_at, now())
   where id = v_run.id
  returning * into v_run;

  update public.user_tasks
     set last_status = 'running', last_run_at = now(), updated_at = now()
   where id = v_task.id;

  return jsonb_build_object(
    'run_id', v_run.id,
    'task_id', v_task.id,
    'user_id', v_task.user_id,
    'title', v_task.title,
    'brief', v_task.brief,
    'cadence', v_task.cadence,
    'timezone', v_task.timezone,
    'run_count', v_task.run_count,
    'last_summary', v_task.last_summary,
    'conversation_id', v_task.conversation_id
  );
end;
$$;

revoke all on function public.suly_task_begin_run(uuid) from public, anon, authenticated;
grant execute on function public.suly_task_begin_run(uuid) to service_role;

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

  update public.user_tasks
     set last_status = v_status,
         last_summary = case when v_status = 'completed' then left(coalesce(p_summary, ''), 2000) else last_summary end,
         updated_at = now()
   where id = v_run.task_id;

  return true;
end;
$$;

revoke all on function public.suly_task_finish_run(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.suly_task_finish_run(uuid, text, text, text) to service_role;

-- The thread a task keeps its own work in, so the next run continues instead of starting over.
create or replace function public.suly_task_attach_conversation(
  p_task_id uuid,
  p_conversation_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.user_tasks
     set conversation_id = p_conversation_id, updated_at = now()
   where id = p_task_id and (conversation_id is null or conversation_id = p_conversation_id);
  return found;
end;
$$;

revoke all on function public.suly_task_attach_conversation(uuid, uuid) from public, anon, authenticated;
grant execute on function public.suly_task_attach_conversation(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------------------------
-- The doors a signed-in page or the bot's tools use. Each one is the caller's own account.
-- ---------------------------------------------------------------------------------------------

create or replace function public.suly_tasks_self()
returns setof public.user_tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return query select * from public.suly_tasks_for(v_user);
end;
$$;

create or replace function public.suly_task_create(
  p_title text,
  p_brief text,
  p_cadence text default 'manual',
  p_at_time time default null,
  p_weekday smallint default null,
  p_interval_hours smallint default null,
  p_run_at timestamptz default null,
  p_timezone text default 'Africa/Cairo'
)
returns public.user_tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return public.suly_task_create_for(v_user, p_title, p_brief, p_cadence, p_at_time, p_weekday, p_interval_hours, p_run_at, p_timezone, 'site');
end;
$$;

create or replace function public.suly_task_edit(
  p_task_id uuid,
  p_title text default null,
  p_brief text default null,
  p_cadence text default null,
  p_at_time time default null,
  p_weekday smallint default null,
  p_interval_hours smallint default null,
  p_run_at timestamptz default null,
  p_timezone text default null
)
returns public.user_tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return public.suly_task_edit_for(v_user, p_task_id, p_title, p_brief, p_cadence, p_at_time, p_weekday, p_interval_hours, p_run_at, p_timezone);
end;
$$;

create or replace function public.suly_task_state(p_task_id uuid, p_state text)
returns public.user_tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return public.suly_task_state_for(v_user, p_task_id, p_state);
end;
$$;

create or replace function public.suly_task_delete(p_task_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return public.suly_task_delete_for(v_user, p_task_id);
end;
$$;

create or replace function public.suly_task_detail(p_task_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return public.suly_task_detail_for(v_user, p_task_id);
end;
$$;

create or replace function public.suly_task_run_now(p_task_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return public.suly_task_run_now_for(v_user, p_task_id);
end;
$$;

revoke all on function public.suly_tasks_self() from public, anon;
revoke all on function public.suly_task_create(text, text, text, time, smallint, smallint, timestamptz, text) from public, anon;
revoke all on function public.suly_task_edit(uuid, text, text, text, time, smallint, smallint, timestamptz, text) from public, anon;
revoke all on function public.suly_task_state(uuid, text) from public, anon;
revoke all on function public.suly_task_delete(uuid) from public, anon;
revoke all on function public.suly_task_detail(uuid) from public, anon;
revoke all on function public.suly_task_run_now(uuid) from public, anon;

grant execute on function public.suly_tasks_self() to authenticated, service_role;
grant execute on function public.suly_task_create(text, text, text, time, smallint, smallint, timestamptz, text) to authenticated, service_role;
grant execute on function public.suly_task_edit(uuid, text, text, text, time, smallint, smallint, timestamptz, text) to authenticated, service_role;
grant execute on function public.suly_task_state(uuid, text) to authenticated, service_role;
grant execute on function public.suly_task_delete(uuid) to authenticated, service_role;
grant execute on function public.suly_task_detail(uuid) to authenticated, service_role;
grant execute on function public.suly_task_run_now(uuid) to authenticated, service_role;

commit;
