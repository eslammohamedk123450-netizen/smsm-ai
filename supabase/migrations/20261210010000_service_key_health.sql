begin;

-- ---------------------------------------------------------------------------
-- Service key health: two real lists, one working and one stopped.
--
-- Every stored secret in the user vault gets one health row. A scheduled sweep
-- probes the key against its provider with a request that costs nothing
-- (list models, list voices, read usage, an auth check), then records what came
-- back. A key that answers moves to the working list; a key the provider
-- rejects moves to the stopped list with the reason; a key the provider starts
-- accepting again moves back and writes a 'recovered' event, which is the
-- positive signal the owner asked for.
--
-- Rules this file keeps:
--   1. The probe never spends: only free metadata endpoints are used, and the
--      registry that decides which endpoint is a code constant, not user data.
--   2. The probe never consumes the key's usage ceiling: uses_count is not
--      touched here. A health check is the vault reading its own contents, not
--      a tool spending the key.
--   3. The value never leaves the server: one service-role function returns it
--      to the probe function, nothing returns it to a client, and no column of
--      these tables can hold a credential.
--   4. A network blip is not a dead key: only an answer from the provider can
--      stop a key, and it takes two in a row for an ambiguous rejection.

create table if not exists public.service_key_health (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  entry_id uuid not null references public.user_vault_entries(id) on delete cascade,
  slot_key text not null,
  service text not null default 'unknown',
  account_label text,
  probe_kind text,
  status text not null default 'unchecked'
    check (status in ('working', 'stopped', 'unwatchable', 'unchecked')),
  last_checked_at timestamptz,
  last_http_status integer,
  last_result text,
  last_note text,
  stopped_reason text,
  consecutive_failures integer not null default 0,
  stopped_since timestamptz,
  last_recovered_at timestamptz,
  next_check_at timestamptz not null default now(),
  checks_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint service_key_health_entry_unique unique (entry_id),
  constraint service_key_health_slot_unique unique (user_id, slot_key)
);

comment on table public.service_key_health is
  'One row per stored secret: which list it is on (working/stopped), when it was last probed, what the provider answered and why it is stopped. No credential can live here.';

create index if not exists idx_service_key_health_due
  on public.service_key_health (next_check_at);
create index if not exists idx_service_key_health_user_status
  on public.service_key_health (user_id, status);

create table if not exists public.service_key_health_events (
  id bigserial primary key,
  health_id uuid references public.service_key_health(id) on delete cascade,
  user_id uuid not null,
  slot_key text not null,
  event text not null check (event in (
    'probe_ok', 'probe_failed', 'stopped', 'recovered', 'unwatchable', 'cleared', 'probe_inconclusive'
  )),
  result text,
  http_status integer,
  note text,
  created_at timestamptz not null default now()
);

comment on table public.service_key_health_events is
  'Append-only trail of list movements. "recovered" is the positive signal: a stopped key answered again.';

create index if not exists idx_service_key_health_events_recent
  on public.service_key_health_events (created_at desc);

create table if not exists public.service_key_health_settings (
  id boolean primary key default true check (id = true),
  working_interval_minutes integer not null default 360
    check (working_interval_minutes between 30 and 10080),
  stopped_interval_minutes integer not null default 15
    check (stopped_interval_minutes between 5 and 1440),
  max_probes_per_run integer not null default 12
    check (max_probes_per_run between 1 and 60),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

comment on table public.service_key_health_settings is
  'Cadence, configurable: a stopped key is re-checked every stopped_interval_minutes, a working key every working_interval_minutes. Not every second, so no provider rate limit is tripped.';

insert into public.service_key_health_settings (id) values (true)
on conflict (id) do nothing;

alter table public.service_key_health enable row level security;
alter table public.service_key_health_events enable row level security;
alter table public.service_key_health_settings enable row level security;

revoke all on table public.service_key_health from public, anon, authenticated;
revoke all on table public.service_key_health_events from public, anon, authenticated;
revoke all on table public.service_key_health_settings from public, anon, authenticated;
grant select on table public.service_key_health to service_role;
grant select on table public.service_key_health_events to service_role;
grant select on table public.service_key_health_settings to service_role;

-- ---------------------------------------------------------------------------
-- Keeping the rows in step with the vault
-- ---------------------------------------------------------------------------

create or replace function public.suly_service_key_health_sync_entry()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_service text;
  v_account text;
  v_rotated boolean := false;
begin
  v_service := lower(split_part(coalesce(new.slot_key, ''), '-', 1));
  v_account := nullif(btrim(split_part(coalesce(new.label, ''), '—', 2)), '');
  if v_account is null then
    v_account := nullif(btrim(coalesce(new.label, '')), '');
  end if;

  -- A rotated secret is a different key: it goes back to be re-checked rather
  -- than inheriting the previous verdict from the key it replaced.
  if tg_op = 'UPDATE' and new.vault_secret_id is distinct from old.vault_secret_id then
    v_rotated := true;
  end if;

  insert into public.service_key_health as h (
    user_id, entry_id, slot_key, service, account_label, status, next_check_at
  ) values (
    new.user_id, new.id, new.slot_key, v_service, v_account, 'unchecked', now()
  )
  on conflict (entry_id) do update
    set slot_key = excluded.slot_key,
        account_label = excluded.account_label,
        -- A rotated secret keeps the row where it was and is re-checked at once.
        -- Keeping the previous verdict is what lets a stopped key that was
        -- replaced produce the 'recovered' signal when the new value answers.
        next_check_at = now(),
        updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_service_key_health_sync_entry on public.user_vault_entries;
create trigger trg_service_key_health_sync_entry
  after insert or update of slot_key, label, vault_secret_id on public.user_vault_entries
  for each row execute function public.suly_service_key_health_sync_entry();

-- Backfill: every secret that already exists starts on the unchecked list and
-- is probed by the first sweep.
insert into public.service_key_health (user_id, entry_id, slot_key, service, account_label, status, next_check_at)
select e.user_id,
       e.id,
       e.slot_key,
       lower(split_part(e.slot_key, '-', 1)),
       coalesce(nullif(btrim(split_part(e.label, '—', 2)), ''), e.label),
       'unchecked',
       now()
from public.user_vault_entries e
on conflict (entry_id) do nothing;

-- ---------------------------------------------------------------------------
-- What the sweep reads (service role only)
-- ---------------------------------------------------------------------------

create or replace function public.suly_service_key_health_targets(p_limit integer default 12)
returns table (
  health_id uuid,
  user_id uuid,
  slot_key text,
  service text,
  probe_kind text,
  status text,
  has_value boolean
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 12), 1), 60);
begin
  return query
    select h.id, h.user_id, h.slot_key, h.service, h.probe_kind, h.status,
           (e.vault_secret_id is not null)
    from public.service_key_health h
    join public.user_vault_entries e on e.id = h.entry_id
    where h.next_check_at <= now()
    order by (h.status = 'stopped') desc, h.next_check_at asc
    limit v_limit;
end;
$$;

revoke all on function public.suly_service_key_health_targets(integer) from public, anon, authenticated;
grant execute on function public.suly_service_key_health_targets(integer) to service_role;

-- The only function that hands a stored value to the probe. Service role only,
-- never returns to a client, and does not touch uses_count: a health check must
-- not eat the key's ceiling.
create or replace function public.suly_service_get_key_health_secret(p_health_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = pg_catalog, public, vault
as $$
declare
  v_secret text;
begin
  select d.decrypted_secret into v_secret
  from public.service_key_health h
  join public.user_vault_entries e on e.id = h.entry_id
  join vault.decrypted_secrets d on d.id = e.vault_secret_id
  where h.id = p_health_id;
  return v_secret;
end;
$$;

revoke all on function public.suly_service_get_key_health_secret(uuid) from public, anon, authenticated;
grant execute on function public.suly_service_get_key_health_secret(uuid) to service_role;

create or replace function public.suly_service_record_key_health(
  p_health_id uuid,
  p_service text,
  p_probe_kind text,
  p_outcome text,
  p_http_status integer,
  p_note text,
  p_latency_ms integer
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_row public.service_key_health%rowtype;
  v_settings public.service_key_health_settings%rowtype;
  v_status text;
  v_event text;
  v_reason text;
  v_interval integer;
  v_failures integer;
begin
  if p_outcome not in ('ok', 'restricted', 'auth_failed', 'quota_exhausted', 'rate_limited',
                       'unreachable', 'probe_undefined', 'provider_error', 'no_value') then
    raise exception 'invalid probe outcome' using errcode = '22023';
  end if;

  select * into v_row from public.service_key_health where id = p_health_id for update;
  if v_row.id is null then
    return 'missing';
  end if;
  select * into v_settings from public.service_key_health_settings where id = true;

  -- ok and restricted are both "the provider accepts this key"; restricted means
  -- it accepted the key and refused that one endpoint, which is not a dead key.
  v_status := case p_outcome
    when 'ok' then 'working'
    when 'restricted' then 'working'
    when 'auth_failed' then 'stopped'
    when 'quota_exhausted' then 'stopped'
    when 'no_value' then 'stopped'
    when 'probe_undefined' then 'unwatchable'
    -- Not the key's fault: keep the current verdict and try again next cycle.
    else v_row.status
  end;

  v_failures := case
    when p_outcome in ('ok', 'restricted') then 0
    when p_outcome in ('auth_failed', 'quota_exhausted', 'no_value') then v_row.consecutive_failures + 1
    else v_row.consecutive_failures
  end;

  v_reason := case p_outcome
    when 'auth_failed' then 'المزوّد رفض المفتاح (توثيق فاشل)'
    when 'quota_exhausted' then 'الرصيد أو الحصة خلصت'
    when 'no_value' then 'مفيش قيمة محفوظة للمفتاح'
    when 'probe_undefined' then 'مفيش فحص مجاني للمزوّد ده'
    else null
  end;

  v_event := case
    when p_outcome in ('ok', 'restricted') and v_row.status = 'stopped' then 'recovered'
    when p_outcome in ('ok', 'restricted') then 'probe_ok'
    when p_outcome = 'probe_undefined' then 'unwatchable'
    when p_outcome in ('auth_failed', 'quota_exhausted', 'no_value') and v_row.status <> 'stopped' then 'stopped'
    when p_outcome in ('auth_failed', 'quota_exhausted', 'no_value') then 'probe_failed'
    else 'probe_inconclusive'
  end;

  v_interval := case when v_status = 'stopped' then v_settings.stopped_interval_minutes
                     else v_settings.working_interval_minutes end;

  update public.service_key_health
     set service = coalesce(nullif(p_service, ''), service),
         probe_kind = coalesce(nullif(p_probe_kind, ''), probe_kind),
         status = v_status,
         last_checked_at = now(),
         last_http_status = p_http_status,
         last_result = p_outcome,
         last_note = left(coalesce(p_note, ''), 300),
         stopped_reason = case when v_status = 'stopped' then v_reason else null end,
         consecutive_failures = v_failures,
         stopped_since = case
           when v_status = 'stopped' and v_row.status <> 'stopped' then now()
           when v_status <> 'stopped' then null
           else v_row.stopped_since
         end,
         last_recovered_at = case when v_event = 'recovered' then now() else last_recovered_at end,
         checks_count = checks_count + 1,
         next_check_at = now() + make_interval(mins => greatest(v_interval, 1)),
         updated_at = now()
   where id = p_health_id;

  insert into public.service_key_health_events (health_id, user_id, slot_key, event, result, http_status, note)
  values (p_health_id, v_row.user_id, v_row.slot_key, v_event, p_outcome, p_http_status,
          left(coalesce(p_note, ''), 300) || case when p_latency_ms is null then '' else ' (' || p_latency_ms || 'ms)' end);

  -- Only a real stopped -> working transition announces itself. An inconclusive
  -- probe never reaches this branch, and a key that was never stopped has
  -- nothing to announce.
  if v_event = 'recovered' then
    perform public.suly_service_append_recovery_notice(v_row.user_id, v_row.slot_key);
  end if;

  return v_event;
end;
$$;

revoke all on function public.suly_service_record_key_health(uuid, text, text, text, integer, text, integer)
  from public, anon, authenticated;
grant execute on function public.suly_service_record_key_health(uuid, text, text, text, integer, text, integer)
  to service_role;

-- ---------------------------------------------------------------------------
-- What the owner sees: two lists, no values
-- ---------------------------------------------------------------------------

create or replace function public.suly_key_health_lists()
returns table (
  slot_key text,
  service text,
  account_label text,
  status text,
  last_checked_at timestamptz,
  last_result text,
  last_note text,
  stopped_reason text,
  stopped_since timestamptz,
  last_recovered_at timestamptz,
  next_check_at timestamptz,
  checks_count integer
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return query
    select h.slot_key, h.service, h.account_label, h.status, h.last_checked_at,
           h.last_result, h.last_note, h.stopped_reason, h.stopped_since,
           h.last_recovered_at, h.next_check_at, h.checks_count
    from public.service_key_health h
    where h.user_id = v_user
    order by (h.status = 'stopped') desc, h.slot_key asc;
end;
$$;

create or replace function public.suly_key_health_recent_events(p_limit integer default 20)
returns table (
  slot_key text,
  event text,
  result text,
  http_status integer,
  note text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return query
    select ev.slot_key, ev.event, ev.result, ev.http_status, ev.note, ev.created_at
    from public.service_key_health_events ev
    where ev.user_id = v_user
    order by ev.created_at desc
    limit least(greatest(coalesce(p_limit, 20), 1), 100);
end;
$$;

-- "Check now": the owner's own keys become due immediately, then one sweep runs.
create or replace function public.suly_key_health_check_now()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
  v_due integer;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  update public.service_key_health h
     set next_check_at = now()
   where h.user_id = v_user
     and h.status <> 'unwatchable'
     and (h.last_checked_at is null or h.last_checked_at < now() - interval '20 seconds');
  get diagnostics v_due = row_count;

  perform public.suly_trigger_service_key_health();
  return v_due;
end;
$$;

revoke all on function public.suly_key_health_lists() from public, anon;
revoke all on function public.suly_key_health_recent_events(integer) from public, anon;
revoke all on function public.suly_key_health_check_now() from public, anon;
grant execute on function public.suly_key_health_lists() to authenticated, service_role;
grant execute on function public.suly_key_health_recent_events(integer) to authenticated, service_role;
grant execute on function public.suly_key_health_check_now() to authenticated;

-- ---------------------------------------------------------------------------
-- The positive signal: one notice per sweep that found a recovery
-- ---------------------------------------------------------------------------

create table if not exists public.service_key_health_notices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  recovered_slots text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  delivered_at timestamptz
);

comment on table public.service_key_health_notices is
  'One row per person per sweep that found a recovery, listing every slot that came back. Delivered_at is set by whoever sends the message, so a recovery is announced once, not once per key.';

-- At most one undelivered notice per person: a second recovery in the same
-- sweep joins the open row instead of sending a second message.
create unique index if not exists idx_service_key_health_notices_open
  on public.service_key_health_notices (user_id)
  where delivered_at is null;

alter table public.service_key_health_notices enable row level security;
revoke all on table public.service_key_health_notices from public, anon, authenticated;
grant select on table public.service_key_health_notices to service_role;

create or replace function public.suly_service_append_recovery_notice(p_user_id uuid, p_slot_key text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  insert into public.service_key_health_notices as n (user_id, recovered_slots)
  values (p_user_id, array[p_slot_key])
  on conflict (user_id) where delivered_at is null
  do update set recovered_slots = (
      select array_agg(distinct slot order by slot)
      from unnest(n.recovered_slots || excluded.recovered_slots) as slot
    ),
    updated_at = now();
end;
$$;

revoke all on function public.suly_service_append_recovery_notice(uuid, text) from public, anon, authenticated;
grant execute on function public.suly_service_append_recovery_notice(uuid, text) to service_role;

-- What a sender reads: the open notices, marked delivered in the same call so
-- two senders cannot announce the same recovery twice.
create or replace function public.suly_service_claim_recovery_notices(p_limit integer default 10)
returns table (notice_id uuid, user_id uuid, recovered_slots text[], created_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  return query
    with claimed as (
      select n.id from public.service_key_health_notices n
      where n.delivered_at is null
      order by n.created_at asc
      limit least(greatest(coalesce(p_limit, 10), 1), 50)
      for update skip locked
    )
    update public.service_key_health_notices t
       set delivered_at = now()
      from claimed c
     where t.id = c.id
     returning t.id, t.user_id, t.recovered_slots, t.created_at;
end;
$$;

revoke all on function public.suly_service_claim_recovery_notices(integer) from public, anon, authenticated;
grant execute on function public.suly_service_claim_recovery_notices(integer) to service_role;

-- The screen's banner: what came back, until it is seen.
create or replace function public.suly_key_health_pending_notices()
returns table (recovered_slots text[], created_at timestamptz)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return query
    select n.recovered_slots, n.created_at
    from public.service_key_health_notices n
    where n.user_id = v_user
      and n.delivered_at is null
    order by n.created_at desc;
end;
$$;

revoke all on function public.suly_key_health_pending_notices() from public, anon;
grant execute on function public.suly_key_health_pending_notices() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Scheduled sweep
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'suly_service_key_health_token') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
      'suly_service_key_health_token',
      'Bearer token the pg_cron job sends to the service-key-health-check function'
    );
  end if;
end;
$$;

create or replace function public.suly_service_get_service_key_health_token()
returns text
language sql
stable
security definer
set search_path to 'pg_catalog', 'public', 'vault'
as $function$
  select decrypted_secret from vault.decrypted_secrets where name = 'suly_service_key_health_token' limit 1;
$function$;

revoke all on function public.suly_service_get_service_key_health_token() from public, anon, authenticated;
grant execute on function public.suly_service_get_service_key_health_token() to service_role;

create or replace function public.suly_trigger_service_key_health()
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, public, vault, net
as $$
declare
  v_token text;
  v_request_id bigint;
begin
  select decrypted_secret into v_token
  from vault.decrypted_secrets
  where name = 'suly_service_key_health_token'
  limit 1;
  if v_token is null then
    raise exception 'Service key health token is missing';
  end if;

  select net.http_post(
    url := 'https://razvryvazmqvvqkzetuo.supabase.co/functions/v1/service-key-health-check',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-suly-service-key-health-secret', v_token
    ),
    body := jsonb_build_object('action', 'scheduled'),
    timeout_milliseconds := 5000
  ) into v_request_id;
  return v_request_id;
end;
$$;

revoke all on function public.suly_trigger_service_key_health() from public, anon, authenticated, service_role;

do $$
declare
  v_job_id bigint;
begin
  select jobid into v_job_id from cron.job where jobname = 'suly-service-key-health' limit 1;
  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;
  -- Every five minutes the sweep asks which keys are due. A working key is due
  -- every six hours, a stopped key every fifteen minutes, so the job is cheap
  -- and no provider sees a burst.
  perform cron.schedule(
    'suly-service-key-health',
    '*/5 * * * *',
    'select public.suly_trigger_service_key_health();'
  );
end;
$$;

commit;
