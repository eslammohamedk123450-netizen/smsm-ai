-- ============================================================
-- ربط الكمبيوتر — a machine that stays connected, and the approval that guards it.
--
-- What this adds, in one place:
--   1. device_bridge_devices    -- one row per computer that was linked
--   2. device_pairings          -- the one-time code a program shows before it is linked
--   3. device_bridge_jobs       -- one row per thing the agent asked that computer to do
--   4. suly_device_take_job     -- the only way a job leaves the queue (one machine, one row)
--   5. suly_my_devices          -- what the account sees on the site
--   6. suly_revoke_device       -- unlink a computer without touching its rows
--   7. suly_expire_device_jobs  -- close what a machine never answered
--
-- The shape of the safety rule is in the data, not only in the code:
--   * a job carries `approval = 'required'` when the server wants a person in the loop;
--     the machine's own policy can raise a job to that state and never lower it
--   * a job in `waiting_approval` has `approval_expires_at`; past it, the decision reads
--     `expired` and the machine refuses, so a forgotten card cannot run an hour later
--   * `decision` is written only by the account that owns the device
--   * a device token is stored as a sha256 hash; the token itself exists only in the
--     machine's own state file and in the one response that handed it over
--
-- These three tables are service_role only. A signed-in client cannot read a device row,
-- a job, or another account's machine by browsing the tables; it uses the RPCs below,
-- which are keyed to auth.uid().
-- ============================================================

begin;

create table if not exists public.device_bridge_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  platform text,
  bridge_version text,
  token_hash text not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  disconnected_at timestamptz,
  revoked_at timestamptz,
  constraint device_bridge_devices_name_length check (char_length(name) between 1 and 60)
);

create index if not exists device_bridge_devices_user_idx
  on public.device_bridge_devices (user_id, created_at desc);

create table if not exists public.device_pairings (
  code text primary key,
  device_name text not null,
  platform text,
  bridge_version text,
  secret_hash text not null,
  device_id uuid references public.device_bridge_devices (id) on delete set null,
  issued_token boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  linked_at timestamptz
);

-- A pairing code that is spent or expired is not a code any more. The sweeper keeps the
-- table small; nothing reads a row past `expires_at` even if the sweep has not run.
create index if not exists device_pairings_expiry_idx on public.device_pairings (expires_at);

create table if not exists public.device_bridge_jobs (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  device_id uuid not null references public.device_bridge_devices (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  action text not null,
  args jsonb not null default '{}'::jsonb,
  approval text not null default 'auto' check (approval in ('auto', 'required')),
  status text not null default 'queued'
    check (status in ('queued', 'running', 'waiting_approval', 'done', 'error', 'denied', 'blocked', 'expired')),
  summary jsonb,
  decision text check (decision in ('approved', 'denied', 'expired')),
  decided_at timestamptz,
  approval_expires_at timestamptz,
  result jsonb,
  created_at timestamptz not null default now(),
  leased_at timestamptz,
  finished_at timestamptz
);

create index if not exists device_bridge_jobs_queue_idx
  on public.device_bridge_jobs (device_id, created_at)
  where status = 'queued';

create index if not exists device_bridge_jobs_user_idx
  on public.device_bridge_jobs (user_id, created_at desc);

create index if not exists device_bridge_jobs_open_idx
  on public.device_bridge_jobs (status, leased_at)
  where status in ('queued', 'running', 'waiting_approval');

-- ------------------------------------------------------------
-- One machine takes one job. `for update skip locked` is the whole reason this is a
-- function: two pollers on the same device (a reopened window, a stale connection that
-- has not timed out yet) must not both be handed the same command, because a shell
-- command run twice is a different outcome than running it once.
-- ------------------------------------------------------------
create or replace function public.suly_device_take_job(p_device_id uuid)
returns setof public.device_bridge_jobs
language sql
security definer
set search_path = public, pg_temp
as $$
  with picked as (
    select j.id
      from public.device_bridge_jobs j
     where j.device_id = p_device_id
       and j.status = 'queued'
     order by j.created_at
     for update skip locked
     limit 1
  )
  update public.device_bridge_jobs j
     set status = 'running',
         leased_at = now()
    from picked p
   where j.id = p.id
  returning j.*;
$$;

revoke all on function public.suly_device_take_job(uuid) from public;
grant execute on function public.suly_device_take_job(uuid) to service_role;

-- ------------------------------------------------------------
-- What the account sees: its own machines only, online computed from the last heartbeat.
-- ------------------------------------------------------------
create or replace function public.suly_my_devices()
returns table (
  id uuid,
  name text,
  platform text,
  bridge_version text,
  online boolean,
  last_seen_at timestamptz,
  created_at timestamptz
)
language sql
security definer
set search_path = public, pg_temp
as $$
  select d.id,
         d.name,
         d.platform,
         d.bridge_version,
         coalesce(d.last_seen_at > now() - interval '60 seconds' and d.disconnected_at is null, false) as online,
         d.last_seen_at,
         d.created_at
    from public.device_bridge_devices d
   where d.user_id = auth.uid()
     and d.revoked_at is null
   order by d.created_at desc;
$$;

revoke all on function public.suly_my_devices() from public;
grant execute on function public.suly_my_devices() to authenticated;

create or replace function public.suly_revoke_device(p_device_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_changed integer;
begin
  update public.device_bridge_devices d
     set revoked_at = now(),
         disconnected_at = coalesce(d.disconnected_at, now())
   where d.id = p_device_id
     and d.user_id = auth.uid()
     and d.revoked_at is null;
  get diagnostics v_changed = row_count;
  -- A revoked machine's queued work will never run; close it now rather than leaving rows
  -- that read as work in flight.
  update public.device_bridge_jobs j
     set status = 'expired',
         finished_at = now(),
         result = coalesce(j.result, jsonb_build_object('status', 'expired', 'error', 'الجهاز اتفصل'))
   where j.device_id = p_device_id
     and j.status in ('queued', 'waiting_approval');
  return v_changed > 0;
end;
$$;

revoke all on function public.suly_revoke_device(uuid) from public;
grant execute on function public.suly_revoke_device(uuid) to authenticated;

-- ------------------------------------------------------------
-- A machine that closed its window, or died, never posts a result. Without this the job
-- reads `running` forever and the chat waits for an answer that is not coming.
-- ------------------------------------------------------------
create or replace function public.suly_expire_device_jobs(p_minutes integer default 3)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_closed integer := 0;
begin
  if p_minutes is null or p_minutes < 1 then
    raise exception 'suly_expire_device_jobs refuses a cutoff below 1 minute';
  end if;

  with closed as (
    update public.device_bridge_jobs j
       set status = 'expired',
           finished_at = now(),
           result = jsonb_build_object(
             'status', 'expired',
             'error', 'الجهاز ما ردّش قبل ما يقفل',
             'finished_at', now()
           )
     where j.status in ('queued', 'running')
       and coalesce(j.leased_at, j.created_at) < now() - make_interval(mins => p_minutes)
    returning j.id
  )
  select count(*) into v_closed from closed;

  -- An approval nobody answered is a no, not a pending forever.
  update public.device_bridge_jobs j
     set decision = 'expired',
         decided_at = now(),
         status = 'denied',
         finished_at = now()
   where j.status = 'waiting_approval'
     and j.approval_expires_at is not null
     and j.approval_expires_at < now();

  return v_closed;
end;
$$;

revoke all on function public.suly_expire_device_jobs(integer) from public;
grant execute on function public.suly_expire_device_jobs(integer) to service_role;

-- ------------------------------------------------------------
-- Row level security: nothing here is readable by a signed-in client directly.
-- ------------------------------------------------------------
alter table public.device_bridge_devices enable row level security;
alter table public.device_pairings enable row level security;
alter table public.device_bridge_jobs enable row level security;

drop policy if exists device_bridge_devices_service_only on public.device_bridge_devices;
create policy device_bridge_devices_service_only on public.device_bridge_devices
  for all to service_role using (true) with check (true);

drop policy if exists device_pairings_service_only on public.device_pairings;
create policy device_pairings_service_only on public.device_pairings
  for all to service_role using (true) with check (true);

drop policy if exists device_bridge_jobs_service_only on public.device_bridge_jobs;
create policy device_bridge_jobs_service_only on public.device_bridge_jobs
  for all to service_role using (true) with check (true);

commit;

-- ------------------------------------------------------------
-- Rollback
--   drop function if exists public.suly_expire_device_jobs(integer);
--   drop function if exists public.suly_revoke_device(uuid);
--   drop function if exists public.suly_my_devices();
--   drop function if exists public.suly_device_take_job(uuid);
--   drop table if exists public.device_bridge_jobs;
--   drop table if exists public.device_pairings;
--   drop table if exists public.device_bridge_devices;
-- ------------------------------------------------------------
