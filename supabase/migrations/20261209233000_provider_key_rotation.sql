begin;

-- Provider key rotation.
--
-- One key serves a model at a time. A cheap probe (the provider's model list)
-- decides whether the live key stays; a quota, auth, rate-limit or malformed
-- failure moves the pointer to the next key that is assigned to that model, and
-- the pointer keeps moving as each key runs out. Nothing here activates every
-- key at once.
--
-- What this file guarantees:
--   1. A key value lives only in Supabase Vault. These tables keep a vault id,
--      a label and health facts; there is no column a client role can read that
--      holds a credential.
--   2. The pointer is per (provider, model), because a key is assigned to
--      specific models: one pointer per provider could not honour that mapping.
--      For any model, exactly one key is live.
--   3. Every switch is written down with its reason, so "which key is live, when
--      was it probed, why did it change" is a query, not a guess.
--   4. The policy itself (which failures switch, how long a key cools down) lives
--      in one place in the code, supabase/functions/_shared/provider_key_rotation.ts.
--      This schema only records what that policy decided.

-- ---------------------------------------------------------------------------
-- Registry
-- ---------------------------------------------------------------------------

create table if not exists public.ai_provider_keys (
  id uuid primary key default gen_random_uuid(),
  provider_id integer not null references public.ai_providers(id) on delete cascade,
  label text not null,
  account_hint text,
  vault_secret_id uuid not null,
  models text[] not null default '{}'::text[],
  priority integer not null default 100,
  status text not null default 'active',
  cooldown_until timestamptz,
  consecutive_failures integer not null default 0,
  last_probe_at timestamptz,
  last_probe_status text,
  last_probe_latency_ms integer,
  last_probe_model_count integer,
  last_error_code text,
  last_error_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ai_provider_keys_label_length check (char_length(btrim(label)) between 1 and 80),
  constraint ai_provider_keys_account_hint_length check (account_hint is null or char_length(account_hint) <= 120),
  constraint ai_provider_keys_priority_range check (priority between 1 and 10000),
  constraint ai_provider_keys_status_check check (status in ('active', 'quota_exhausted', 'auth_failed', 'rate_limited', 'unhealthy', 'disabled')),
  constraint ai_provider_keys_failures_non_negative check (consecutive_failures >= 0),
  constraint ai_provider_keys_models_size check (cardinality(models) <= 200),
  constraint ai_provider_keys_provider_label unique (provider_id, label)
);

comment on table public.ai_provider_keys is
  'One provider credential per row: where it lives in Vault, which models it may serve, and its health. Never stores the key value.';
comment on column public.ai_provider_keys.models is
  'Model identifiers this key may serve. Empty means every model of the provider. A switch only considers keys that cover the model being served.';
comment on column public.ai_provider_keys.status is
  'active = may serve; quota_exhausted / auth_failed / rate_limited / unhealthy = why it is out, with cooldown_until saying when it may be tried again; disabled = stays out until an admin re-enables it.';

create index if not exists ai_provider_keys_provider_order_idx
  on public.ai_provider_keys (provider_id, priority, created_at);

create table if not exists public.ai_provider_key_live (
  provider_id integer not null references public.ai_providers(id) on delete cascade,
  model_identifier text not null,
  key_id uuid references public.ai_provider_keys(id) on delete set null,
  since timestamptz not null default now(),
  reason_code text not null default 'initial',
  primary key (provider_id, model_identifier),
  constraint ai_provider_key_live_model_length check (char_length(model_identifier) between 1 and 200)
);

comment on table public.ai_provider_key_live is
  'The live key for one model. Exactly one row per (provider, model); a null key_id means the chain for that model is exhausted and needs a working key.';

create table if not exists public.ai_provider_key_events (
  id bigserial primary key,
  provider_id integer not null references public.ai_providers(id) on delete cascade,
  from_key_id uuid,
  to_key_id uuid,
  model_identifier text,
  event text not null,
  reason_code text,
  detail text,
  created_at timestamptz not null default now(),
  constraint ai_provider_key_events_event_check check (event in (
    'register', 'probe_ok', 'recovered', 'probe_failed', 'failure', 'switch', 'chain_exhausted', 'manual_status'
  )),
  constraint ai_provider_key_events_detail_length check (detail is null or char_length(detail) <= 400)
);

comment on table public.ai_provider_key_events is
  'Why the live key changed: one row per probe, failure, switch, manual change or exhausted chain. detail is redacted before it is written.';

create index if not exists ai_provider_key_events_recent_idx
  on public.ai_provider_key_events (provider_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Access: admins read, service role works, nobody else touches it
-- ---------------------------------------------------------------------------

alter table public.ai_provider_keys enable row level security;
alter table public.ai_provider_key_live enable row level security;
alter table public.ai_provider_key_events enable row level security;

revoke all on table public.ai_provider_keys from public, anon, authenticated;
revoke all on table public.ai_provider_key_live from public, anon, authenticated;
revoke all on table public.ai_provider_key_events from public, anon, authenticated;

grant select on table public.ai_provider_keys to authenticated;
grant select on table public.ai_provider_key_live to authenticated;
grant select on table public.ai_provider_key_events to authenticated;
grant all on table public.ai_provider_keys to service_role;
grant all on table public.ai_provider_key_live to service_role;
grant all on table public.ai_provider_key_events to service_role;
grant usage, select on sequence public.ai_provider_key_events_id_seq to service_role;

drop policy if exists ai_provider_keys_admin_read on public.ai_provider_keys;
create policy ai_provider_keys_admin_read
  on public.ai_provider_keys for select to authenticated
  using (public.suly_is_admin());

drop policy if exists ai_provider_key_live_admin_read on public.ai_provider_key_live;
create policy ai_provider_key_live_admin_read
  on public.ai_provider_key_live for select to authenticated
  using (public.suly_is_admin());

drop policy if exists ai_provider_key_events_admin_read on public.ai_provider_key_events;
create policy ai_provider_key_events_admin_read
  on public.ai_provider_key_events for select to authenticated
  using (public.suly_is_admin());

-- ---------------------------------------------------------------------------
-- The owner-facing state
-- ---------------------------------------------------------------------------

create or replace view public.suly_provider_key_status
with (security_invoker = true) as
select
  k.provider_id,
  p.name as provider_name,
  p.provider_type,
  k.id as key_id,
  k.label,
  k.account_hint,
  k.status,
  k.priority,
  k.models,
  coalesce(
    array_agg(l.model_identifier order by l.model_identifier) filter (where l.model_identifier is not null),
    '{}'::text[]
  ) as live_for_models,
  k.last_probe_at,
  k.last_probe_status,
  k.last_probe_latency_ms,
  k.last_probe_model_count,
  k.last_error_code,
  k.last_error_at,
  k.cooldown_until,
  k.consecutive_failures
from public.ai_provider_keys k
join public.ai_providers p on p.id = k.provider_id
left join public.ai_provider_key_live l on l.key_id = k.id
group by
  k.provider_id, p.name, p.provider_type, k.id, k.label, k.account_hint, k.status,
  k.priority, k.models, k.last_probe_at, k.last_probe_status, k.last_probe_latency_ms,
  k.last_probe_model_count, k.last_error_code, k.last_error_at, k.cooldown_until,
  k.consecutive_failures;

comment on view public.suly_provider_key_status is
  'Which key is live for which model, when each key was last probed and why it is out. Carries no credential.';

create or replace view public.suly_provider_key_switch_log
with (security_invoker = true) as
select
  e.id,
  e.created_at,
  p.name as provider_name,
  e.model_identifier,
  e.event,
  e.reason_code,
  e.detail,
  fk.label as from_label,
  tk.label as to_label
from public.ai_provider_key_events e
join public.ai_providers p on p.id = e.provider_id
left join public.ai_provider_keys fk on fk.id = e.from_key_id
left join public.ai_provider_keys tk on tk.id = e.to_key_id;

comment on view public.suly_provider_key_switch_log is
  'The switch history: which key was replaced by which, and why.';

-- Both views read the tables above with the caller's own privileges, so an
-- authenticated non-admin gets no rows. The admin screen reads them directly.
grant select on public.suly_provider_key_status to authenticated, service_role;
grant select on public.suly_provider_key_switch_log to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Registering a key (admin)
-- ---------------------------------------------------------------------------

create or replace function public.suly_admin_register_provider_key(
  p_user_id uuid,
  p_provider_id integer,
  p_label text,
  p_account_hint text,
  p_api_key text,
  p_models text[],
  p_priority integer
)
returns uuid
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'auth', 'vault'
as $function$
declare
  v_label text := btrim(coalesce(p_label, ''));
  v_models text[];
  v_key_id uuid;
  v_vault_id uuid;
  v_provider_name text;
begin
  if p_user_id is null or not exists (
    select 1
    from public.suly_admins a
    join public.suly_profiles pr on pr.id = a.user_id
    where a.user_id = p_user_id and pr.is_banned = false
  ) then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  select name into v_provider_name from public.ai_providers where id = p_provider_id;
  if v_provider_name is null then
    raise exception 'Unknown provider' using errcode = '22023';
  end if;

  if char_length(v_label) not between 1 and 80 then
    raise exception 'Invalid key label' using errcode = '22023';
  end if;
  if p_api_key is null or char_length(btrim(p_api_key)) not between 8 and 16384 then
    raise exception 'Invalid provider key' using errcode = '22023';
  end if;
  if p_priority is null or p_priority < 1 or p_priority > 10000 then
    raise exception 'Invalid priority' using errcode = '22023';
  end if;

  -- Empty array means "every model of this provider"; null is treated the same
  -- way so an admin form that sends nothing cannot accidentally serve none.
  v_models := coalesce(p_models, '{}'::text[]);
  if cardinality(v_models) > 200 then
    raise exception 'Too many assigned models' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('suly-provider-key:' || p_provider_id::text || ':' || lower(v_label), 0)
  );

  select id, vault_secret_id into v_key_id, v_vault_id
  from public.ai_provider_keys
  where provider_id = p_provider_id and lower(label) = lower(v_label)
  for update;

  if v_key_id is null then
    insert into public.ai_provider_keys (provider_id, label, account_hint, vault_secret_id, models, priority)
    values (
      p_provider_id,
      v_label,
      nullif(btrim(coalesce(p_account_hint, '')), ''),
      gen_random_uuid(),
      v_models,
      p_priority
    )
    returning id, vault_secret_id into v_key_id, v_vault_id;

    v_vault_id := vault.create_secret(
      btrim(p_api_key),
      'suly-provider-key-' || v_key_id::text,
      'Provider key ' || v_label || ' for ' || v_provider_name || '; read only by the router and the key prober'
    );

    update public.ai_provider_keys set vault_secret_id = v_vault_id where id = v_key_id;
    insert into public.ai_provider_key_events (provider_id, to_key_id, event, reason_code)
    values (p_provider_id, v_key_id, 'register', 'registered');
  else
    perform vault.update_secret(v_vault_id, btrim(p_api_key), null, null);
    update public.ai_provider_keys
       set account_hint = nullif(btrim(coalesce(p_account_hint, '')), ''),
           models = v_models,
           priority = p_priority,
           status = 'active',
           cooldown_until = null,
           consecutive_failures = 0,
           updated_at = now()
     where id = v_key_id;
    insert into public.ai_provider_key_events (provider_id, to_key_id, event, reason_code)
    values (p_provider_id, v_key_id, 'register', 'updated');
  end if;

  return v_key_id;
end;
$function$;

revoke all on function public.suly_admin_register_provider_key(uuid, integer, text, text, text, text[], integer)
  from public, anon, authenticated;
grant execute on function public.suly_admin_register_provider_key(uuid, integer, text, text, text, text[], integer)
  to service_role;

create or replace function public.suly_admin_set_provider_key_status(
  p_user_id uuid,
  p_key_id uuid,
  p_status text,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'auth'
as $function$
declare
  v_provider_id integer;
begin
  if p_user_id is null or not exists (
    select 1
    from public.suly_admins a
    join public.suly_profiles pr on pr.id = a.user_id
    where a.user_id = p_user_id and pr.is_banned = false
  ) then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if p_status not in ('active', 'quota_exhausted', 'auth_failed', 'rate_limited', 'unhealthy', 'disabled') then
    raise exception 'Invalid key status' using errcode = '22023';
  end if;

  update public.ai_provider_keys
     set status = p_status,
         cooldown_until = null,
         consecutive_failures = case when p_status = 'active' then 0 else consecutive_failures end,
         updated_at = now()
   where id = p_key_id
   returning provider_id into v_provider_id;

  if v_provider_id is null then
    raise exception 'Unknown provider key' using errcode = '22023';
  end if;

  insert into public.ai_provider_key_events (provider_id, from_key_id, event, reason_code, detail)
  values (v_provider_id, p_key_id, 'manual_status', p_status, left(coalesce(p_reason, ''), 400));

  -- Disabling the live key must not leave a pointer on it.
  if p_status = 'disabled' then
    perform public.suly_service_advance_provider_key(p_key_id, null);
  end if;
end;
$function$;

revoke all on function public.suly_admin_set_provider_key_status(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.suly_admin_set_provider_key_status(uuid, uuid, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- Reading the registry (service role: router and prober)
-- ---------------------------------------------------------------------------

create or replace function public.suly_service_list_provider_keys()
returns table (
  provider_id integer,
  provider_name text,
  provider_type text,
  base_url text,
  provider_enabled boolean,
  key_id uuid,
  label text,
  models text[],
  priority integer,
  status text,
  cooldown_until timestamptz,
  consecutive_failures integer,
  last_probe_at timestamptz,
  last_probe_status text
)
language sql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $function$
  select
    k.provider_id,
    p.name,
    p.provider_type,
    p.base_url,
    p.enabled,
    k.id,
    k.label,
    k.models,
    k.priority,
    k.status,
    k.cooldown_until,
    k.consecutive_failures,
    k.last_probe_at,
    k.last_probe_status
  from public.ai_provider_keys k
  join public.ai_providers p on p.id = k.provider_id
  order by p.name, k.priority, k.created_at, k.id;
$function$;

revoke all on function public.suly_service_list_provider_keys() from public, anon, authenticated;
grant execute on function public.suly_service_list_provider_keys() to service_role;

create or replace function public.suly_service_get_provider_key_secret(p_key_id uuid)
returns text
language sql
stable
security definer
set search_path to 'pg_catalog', 'public', 'vault'
as $function$
  select ds.decrypted_secret
  from public.ai_provider_keys k
  join vault.decrypted_secrets ds on ds.id = k.vault_secret_id
  where k.id = p_key_id;
$function$;

revoke all on function public.suly_service_get_provider_key_secret(uuid) from public, anon, authenticated;
grant execute on function public.suly_service_get_provider_key_secret(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Choosing the key
-- ---------------------------------------------------------------------------

create or replace function public.suly_service_get_active_provider_key(
  p_provider_id integer,
  p_model_identifier text
)
returns table (configured boolean, key_id uuid, api_key text, consecutive_failures integer)
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'vault'
as $function$
declare
  v_configured boolean;
  v_key_id uuid;
  v_vault_id uuid;
  v_failures integer := 0;
begin
  select exists (
    select 1 from public.ai_provider_keys k where k.provider_id = p_provider_id
  ) into v_configured;

  -- No registry rows: the caller keeps using the provider's single legacy key.
  if not v_configured then
    return query select false, null::uuid, null::text, 0;
    return;
  end if;

  select l.key_id into v_key_id
  from public.ai_provider_key_live l
  where l.provider_id = p_provider_id
    and l.model_identifier = p_model_identifier;

  if v_key_id is not null and not exists (
    select 1
    from public.ai_provider_keys k
    where k.id = v_key_id
      and k.provider_id = p_provider_id
      and k.status <> 'disabled'
      and (k.cooldown_until is null or k.cooldown_until <= now())
      and (cardinality(k.models) = 0 or p_model_identifier = any (k.models))
  ) then
    v_key_id := null;
  end if;

  if v_key_id is null then
    select k.id into v_key_id
    from public.ai_provider_keys k
    where k.provider_id = p_provider_id
      and k.status <> 'disabled'
      and (k.cooldown_until is null or k.cooldown_until <= now())
      and (cardinality(k.models) = 0 or p_model_identifier = any (k.models))
    order by k.priority asc, k.created_at asc, k.id asc
    limit 1;

    insert into public.ai_provider_key_live (provider_id, model_identifier, key_id, since, reason_code)
    values (
      p_provider_id,
      p_model_identifier,
      v_key_id,
      now(),
      case when v_key_id is null then 'chain_exhausted' else 'initial' end
    )
    on conflict (provider_id, model_identifier)
    do update set key_id = excluded.key_id, since = now(), reason_code = excluded.reason_code;
  end if;

  if v_key_id is null then
    return query select true, null::uuid, null::text, 0;
    return;
  end if;

  select k.vault_secret_id, k.consecutive_failures
    into v_vault_id, v_failures
  from public.ai_provider_keys k
  where k.id = v_key_id;

  return query
    select true, v_key_id,
      (select ds.decrypted_secret from vault.decrypted_secrets ds where ds.id = v_vault_id),
      coalesce(v_failures, 0);
end;
$function$;

revoke all on function public.suly_service_get_active_provider_key(integer, text) from public, anon, authenticated;
grant execute on function public.suly_service_get_active_provider_key(integer, text) to service_role;

-- Moves every pointer that sits on a dead key to the next eligible key for that
-- model. Returns one row per model whose pointer moved (or ran out).
create or replace function public.suly_service_advance_provider_key(
  p_key_id uuid,
  p_model_identifier text default null
)
returns table (model_identifier text, new_key_id uuid)
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  r record;
  v_next uuid;
  v_provider_id integer;
begin
  select k.provider_id into v_provider_id from public.ai_provider_keys k where k.id = p_key_id;

  for r in
    select l.model_identifier, l.provider_id
    from public.ai_provider_key_live l
    where l.key_id = p_key_id
      and (p_model_identifier is null or l.model_identifier = p_model_identifier)
    order by l.model_identifier
  loop
    select k.id into v_next
    from public.ai_provider_keys k
    where k.provider_id = r.provider_id
      and k.id <> p_key_id
      and k.status <> 'disabled'
      and (k.cooldown_until is null or k.cooldown_until <= now())
      and (cardinality(k.models) = 0 or r.model_identifier = any (k.models))
    order by k.priority asc, k.created_at asc, k.id asc
    limit 1;

    update public.ai_provider_key_live l2
       set key_id = v_next,
           since = now(),
           reason_code = case when v_next is null then 'chain_exhausted' else 'failover' end
     where l2.provider_id = r.provider_id
       and l2.model_identifier = r.model_identifier;

    insert into public.ai_provider_key_events (provider_id, from_key_id, to_key_id, model_identifier, event, reason_code)
    values (
      r.provider_id,
      p_key_id,
      v_next,
      r.model_identifier,
      case when v_next is null then 'chain_exhausted' else 'switch' end,
      case when v_next is null then 'chain_exhausted' else 'failover' end
    );

    model_identifier := r.model_identifier;
    new_key_id := v_next;
    return next;
  end loop;
end;
$function$;

revoke all on function public.suly_service_advance_provider_key(uuid, text) from public, anon, authenticated;
grant execute on function public.suly_service_advance_provider_key(uuid, text) to service_role;

-- A failure seen on a real request. The policy that decided p_status,
-- p_switches and p_cooldown_seconds lives in provider_key_rotation.ts.
create or replace function public.suly_service_apply_provider_key_failure(
  p_key_id uuid,
  p_model_identifier text,
  p_status text,
  p_code text,
  p_detail text,
  p_switches boolean,
  p_cooldown_seconds integer
)
returns uuid
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_provider_id integer;
  v_next uuid;
begin
  if p_status not in ('active', 'quota_exhausted', 'auth_failed', 'rate_limited', 'unhealthy', 'disabled') then
    raise exception 'Invalid key status' using errcode = '22023';
  end if;

  update public.ai_provider_keys
     set status = p_status,
         cooldown_until = case
           when p_cooldown_seconds is null or p_cooldown_seconds <= 0 then null
           else now() + make_interval(secs => least(greatest(p_cooldown_seconds, 0), 2592000))
         end,
         consecutive_failures = consecutive_failures + 1,
         last_error_code = left(coalesce(p_code, ''), 80),
         last_error_at = now(),
         updated_at = now()
   where id = p_key_id
   returning provider_id into v_provider_id;

  if v_provider_id is null then
    return null;
  end if;

  insert into public.ai_provider_key_events (provider_id, from_key_id, model_identifier, event, reason_code, detail)
  values (v_provider_id, p_key_id, p_model_identifier, 'failure', left(coalesce(p_code, ''), 80), left(coalesce(p_detail, ''), 400));

  if coalesce(p_switches, false) then
    select a.new_key_id into v_next
    from public.suly_service_advance_provider_key(p_key_id, p_model_identifier) a
    limit 1;
  end if;

  return v_next;
end;
$function$;

revoke all on function public.suly_service_apply_provider_key_failure(uuid, text, text, text, text, boolean, integer)
  from public, anon, authenticated;
grant execute on function public.suly_service_apply_provider_key_failure(uuid, text, text, text, text, boolean, integer)
  to service_role;

-- A probe result. A good probe restores the key to active; a bad one cools it
-- down and, when the policy says so, moves every pointer that sits on it.
create or replace function public.suly_service_record_provider_key_probe(
  p_key_id uuid,
  p_status text,
  p_code text,
  p_detail text,
  p_latency_ms integer,
  p_model_count integer,
  p_switches boolean,
  p_cooldown_seconds integer
)
returns void
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_provider_id integer;
  v_previous_status text;
begin
  if p_status not in ('active', 'quota_exhausted', 'auth_failed', 'rate_limited', 'unhealthy', 'disabled') then
    raise exception 'Invalid key status' using errcode = '22023';
  end if;

  select status into v_previous_status
  from public.ai_provider_keys
  where id = p_key_id
  for update;

  if v_previous_status is null then
    return;
  end if;

  update public.ai_provider_keys
     set last_probe_at = now(),
         last_probe_status = left(coalesce(p_code, ''), 80),
         last_probe_latency_ms = greatest(coalesce(p_latency_ms, 0), 0),
         last_probe_model_count = greatest(coalesce(p_model_count, 0), 0),
         status = case when status = 'disabled' then status else p_status end,
         cooldown_until = case
           when status = 'disabled' then cooldown_until
           when p_status = 'active' then null
           when p_cooldown_seconds is null or p_cooldown_seconds <= 0 then cooldown_until
           else now() + make_interval(secs => least(greatest(p_cooldown_seconds, 0), 2592000))
         end,
         consecutive_failures = case when p_status = 'active' then 0 else consecutive_failures + 1 end,
         last_error_code = case when p_status = 'active' then null else left(coalesce(p_code, ''), 80) end,
         last_error_at = case when p_status = 'active' then last_error_at else now() end,
         updated_at = now()
   where id = p_key_id
   returning provider_id into v_provider_id;

  insert into public.ai_provider_key_events (provider_id, to_key_id, event, reason_code, detail)
  values (
    v_provider_id,
    p_key_id,
    case
      when coalesce(p_code, '') = 'ok' and v_previous_status <> 'active' then 'recovered'
      when coalesce(p_code, '') = 'ok' then 'probe_ok'
      else 'probe_failed'
    end,
    left(coalesce(p_code, ''), 80),
    left(coalesce(p_detail, ''), 400)
  );

  if p_status <> 'active' and coalesce(p_switches, false) then
    perform public.suly_service_advance_provider_key(p_key_id, null);
  end if;
end;
$function$;

revoke all on function public.suly_service_record_provider_key_probe(uuid, text, text, text, integer, integer, boolean, integer)
  from public, anon, authenticated;
grant execute on function public.suly_service_record_provider_key_probe(uuid, text, text, text, integer, integer, boolean, integer)
  to service_role;

-- ---------------------------------------------------------------------------
-- Scheduled probe
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'suly_provider_key_probe_token') then
    perform vault.create_secret(
      -- pg_catalog only: no dependency on which schema pgcrypto was installed in.
      replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
      'suly_provider_key_probe_token',
      'Bearer token the pg_cron job sends to the provider-key-probe function'
    );
  end if;
end;
$$;

create or replace function public.suly_service_get_provider_key_probe_token()
returns text
language sql
stable
security definer
set search_path to 'pg_catalog', 'public', 'vault'
as $function$
  select decrypted_secret from vault.decrypted_secrets where name = 'suly_provider_key_probe_token' limit 1;
$function$;

revoke all on function public.suly_service_get_provider_key_probe_token() from public, anon, authenticated;
grant execute on function public.suly_service_get_provider_key_probe_token() to service_role;

create or replace function public.suly_trigger_provider_key_probe()
returns bigint
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'vault', 'net'
as $$
declare
  v_token text;
  v_request_id bigint;
begin
  select decrypted_secret into v_token
  from vault.decrypted_secrets
  where name = 'suly_provider_key_probe_token'
  limit 1;
  if v_token is null then
    raise exception 'Provider key probe token is missing';
  end if;

  select net.http_post(
    url := 'https://razvryvazmqvvqkzetuo.supabase.co/functions/v1/provider-key-probe',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-suly-provider-key-probe-secret', v_token
    ),
    body := jsonb_build_object('action', 'scheduled'),
    timeout_milliseconds := 5000
  ) into v_request_id;
  return v_request_id;
end;
$$;

revoke all on function public.suly_trigger_provider_key_probe() from public, anon, authenticated, service_role;

do $$
declare
  v_job_id bigint;
begin
  select jobid into v_job_id from cron.job where jobname = 'suly-provider-key-probe' limit 1;
  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;
  perform cron.schedule(
    'suly-provider-key-probe',
    '*/30 * * * *',
    'select public.suly_trigger_provider_key_probe();'
  );
end;
$$;

commit;
