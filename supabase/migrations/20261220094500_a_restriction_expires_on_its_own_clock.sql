-- supabase/migrations/20261220094500_a_restriction_expires_on_its_own_clock.sql
--
-- Two defects, one cause: a restriction has no clock of its own, and the job that releases it
-- reports success without saying what it did.
--
-- Measured 2026-12-19 from the live database:
--   * cron.job 'suly-model-health-recovery' exists, */20, active, 753 runs since 9 Dec, every one
--     'succeeded' - and on 18 Dec the seven restrictions were released BY HAND at 19:45 and written
--     into deploy_log as such. The job ran every 20 minutes through that window and released nothing.
--   * The release condition is `coalesce(restricted_at, updated_at) < now() - cooldown`. updated_at is
--     bumped by every probe run, so a row with a null restricted_at restarts its own age on every
--     probe and is never old enough to release. A timestamp that keeps moving cannot measure age.
--
-- What changes:
--   1. ai_model_health.expires_at - the moment this restriction stops applying, set once when the
--      restriction is written and never touched again while it stands. A restriction is now a fact
--      with a deadline instead of a state somebody has to notice.
--   2. The release reads expires_at only. No traffic, no probe, no success: when the clock passes,
--      the next cron run frees the model. A model that is genuinely broken is restricted again by
--      the next probe, which is the correct order of events.
--   3. Every recovery run writes one row into suly_model_restriction_log with the number it released,
--      including zero. A run that releases nothing is a fact worth reading, and 'succeeded' is not it.
--
-- What does not change: the three-strike rule, the guard, the cooldown value, and which models serve.

begin;

-- 1. the deadline on the row.
alter table public.ai_model_health
  add column if not exists expires_at timestamptz;

comment on column public.ai_model_health.expires_at is
  'When this auto_restriction stops applying. Set once when the restriction is written, cleared when it is released. The release job reads only this column.';

-- Existing restrictions get their deadline from the cooldown they should have had.
update public.ai_model_health h
   set expires_at = coalesce(h.restricted_at, h.updated_at) + make_interval(mins => coalesce(s.auto_recovery_cooldown_minutes, 30))
  from public.ai_router_settings s
 where s.id = 1
   and h.auto_restricted = true
   and h.expires_at is null;

-- 2. the deadline is written with the restriction, by whoever writes it.
create or replace function public.suly_stamp_restriction_expiry()
returns trigger
language plpgsql
security definer
set search_path = 'pg_catalog', 'public'
as $$
declare
  v_cooldown integer := 30;
begin
  if new.auto_restricted is not true then
    new.expires_at := null;
    return new;
  end if;

  -- A restriction that is already standing keeps its original deadline: re-running a probe must not
  -- push the clock forward, which is exactly the defect this column replaces.
  if tg_op = 'UPDATE' and old.auto_restricted is true and old.expires_at is not null then
    new.expires_at := old.expires_at;
    return new;
  end if;

  select coalesce(auto_recovery_cooldown_minutes, 30) into v_cooldown
    from public.ai_router_settings where id = 1;
  new.expires_at := now() + make_interval(mins => greatest(5, least(coalesce(v_cooldown, 30), 1440)));
  return new;
end;
$$;

drop trigger if exists stamp_restriction_expiry on public.ai_model_health;
create trigger stamp_restriction_expiry
before insert or update of auto_restricted on public.ai_model_health
for each row execute function public.suly_stamp_restriction_expiry();

-- 3. the release reads the deadline, and nothing else.
create or replace function public.suly_reset_stale_model_restrictions(p_cooldown_minutes integer default 30)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_count integer := 0;
begin
  update public.ai_model_health
     set auto_restricted = false,
         restriction_reason = null,
         restricted_at = null,
         expires_at = null,
         consecutive_failures = 0,
         failure_window_started_at = null,
         updated_at = now()
   where auto_restricted = true
     and (
       -- the deadline, when the row has one
       (expires_at is not null and expires_at <= now())
       -- a row restricted before this column existed: age it once, from a timestamp that does not move
       or (expires_at is null and restricted_at is not null
           and restricted_at < now() - make_interval(mins => greatest(5, least(coalesce(p_cooldown_minutes, 30), 1440))))
       -- no timestamps at all: it cannot be aged, so it is released rather than stranded
       or (expires_at is null and restricted_at is null)
     );

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.suly_reset_stale_model_restrictions(integer) from public, anon, authenticated;
grant execute on function public.suly_reset_stale_model_restrictions(integer) to service_role;

-- 4. every recovery run says what it did, including nothing.
create table if not exists public.suly_model_restriction_log (
  id bigserial primary key,
  ran_at timestamptz not null default now(),
  released integer not null,
  probe_request_id bigint,
  note text
);

create or replace function public.suly_trigger_model_recovery()
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, public, net, vault
as $$
declare
  v_token text;
  v_request_id bigint;
  v_released integer;
  v_cooldown integer := 30;
begin
  select coalesce(auto_recovery_cooldown_minutes, 30) into v_cooldown
    from public.ai_router_settings where id = 1;

  v_released := public.suly_reset_stale_model_restrictions(v_cooldown);

  select decrypted_secret into v_token
    from vault.decrypted_secrets
   where name = 'suly_model_health_check_token'
   limit 1;

  if v_token is not null then
    select net.http_post(
      url := 'https://razvryvazmqvvqkzetuo.supabase.co/functions/v1/model-health-check',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-suly-health-check-secret', v_token
      ),
      body := jsonb_build_object('action', 'scheduled', 'released', v_released),
      timeout_milliseconds := 5000
    ) into v_request_id;
  end if;

  -- The row that makes a silent run visible. released = 0 on a normal day; a long run of zeros while
  -- restrictions stand is the shape of the 18 Dec failure, and it is readable without a probe.
  insert into public.suly_model_restriction_log (released, probe_request_id, note)
  values (
    v_released,
    v_request_id,
    case when v_token is null then 'no health-check token: released only' else null end
  );

  return v_request_id;
end;
$$;

commit;

-- After this lands, the check that matters:
--
--   select to_char(ran_at,'MM-DD HH24:MI'), released, note
--     from public.suly_model_restriction_log order by ran_at desc limit 10;
--
--   select model_id, to_char(expires_at,'MM-DD HH24:MI') from public.ai_model_health
--    where auto_restricted;
--
-- A restriction now carries the moment it stops, and a run that frees nothing says so in a row.
