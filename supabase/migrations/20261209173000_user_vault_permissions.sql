begin;

-- Permission layer for the user secret vault.
--
-- A stored secret is not a licence to use it. Using one takes a grant the user
-- gave on a link, for one secret and one action, either once or until revoked.
-- The usage ceiling declared when the secret was captured is checked in the
-- same function that hands the value out, so a secret that hits its ceiling
-- stops working instead of failing open.

create table if not exists public.user_vault_permission_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  slot_key text not null,
  action_key text not null,
  reason text,
  token_hash text not null unique,
  created_by uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  answered_at timestamptz,
  decision text check (decision is null or decision in ('once', 'always', 'denied')),
  grant_id uuid,
  constraint user_vault_permission_requests_ttl check (expires_at > created_at),
  constraint user_vault_permission_requests_slot_key check (slot_key ~ '^[a-z0-9][a-z0-9_.-]{1,63}$'),
  constraint user_vault_permission_requests_action_key check (action_key ~ '^[a-z0-9][a-z0-9_.:-]{1,63}$'),
  constraint user_vault_permission_requests_reason_length check (reason is null or char_length(reason) <= 500)
);

comment on table public.user_vault_permission_requests is
  'A permission the agent asked for, answered on a single-use link with allow once, allow always or deny. Only the SHA-256 hash of the token is stored.';

create table if not exists public.user_vault_grants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  slot_key text not null,
  action_key text not null,
  scope text not null check (scope in ('once', 'always')),
  uses_limit integer not null check (uses_limit between 1 and 100000),
  uses_count integer not null default 0 check (uses_count >= 0),
  status text not null default 'active' check (status in ('active', 'consumed', 'revoked', 'expired')),
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  request_id uuid references public.user_vault_permission_requests(id) on delete set null,
  constraint user_vault_grants_slot_key check (slot_key ~ '^[a-z0-9][a-z0-9_.-]{1,63}$'),
  constraint user_vault_grants_action_key check (action_key ~ '^[a-z0-9][a-z0-9_.:-]{1,63}$')
);

comment on table public.user_vault_grants is
  'One user decision about one secret and one action: allow once (one use, short life) or allow always (until revoked or the secret''s ceiling is reached). Rows are kept after revocation as the audit trail.';

create index if not exists idx_user_vault_grants_lookup
  on public.user_vault_grants (user_id, slot_key, action_key, status);
create index if not exists idx_user_vault_permission_requests_user
  on public.user_vault_permission_requests (user_id, created_at desc);

alter table public.user_vault_permission_requests enable row level security;
alter table public.user_vault_grants enable row level security;

revoke all on table public.user_vault_permission_requests from public, anon, authenticated;
revoke all on table public.user_vault_grants from public, anon, authenticated;
grant select on table public.user_vault_permission_requests to service_role;
grant select on table public.user_vault_grants to service_role;

-- ---------------------------------------------------------------------------
-- The agent asks; the user answers
-- ---------------------------------------------------------------------------

create or replace function public.suly_vault_request_permission_internal(
  p_user_id uuid,
  p_slot_key text,
  p_action_key text,
  p_reason text,
  p_ttl_minutes integer,
  p_created_by uuid
)
returns table (request_id uuid, request_token text, request_expires_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_slot_key text := lower(btrim(coalesce(p_slot_key, '')));
  v_action_key text := lower(btrim(coalesce(p_action_key, '')));
  v_ttl integer := coalesce(p_ttl_minutes, 30);
  v_entry public.user_vault_entries%rowtype;
  v_token text;
  v_id uuid := gen_random_uuid();
  v_expires timestamptz;
begin
  if p_user_id is null then
    raise exception 'user required' using errcode = '22023';
  end if;
  if v_slot_key !~ '^[a-z0-9][a-z0-9_.-]{1,63}$' then
    raise exception 'invalid slot key' using errcode = '22023';
  end if;
  if v_action_key !~ '^[a-z0-9][a-z0-9_.:-]{1,63}$' then
    raise exception 'invalid action key' using errcode = '22023';
  end if;
  if v_ttl < 5 or v_ttl > 1440 then
    raise exception 'invalid link lifetime' using errcode = '22023';
  end if;
  if char_length(coalesce(p_reason, '')) > 500 then
    raise exception 'invalid reason' using errcode = '22023';
  end if;

  select * into v_entry
  from public.user_vault_entries e
  where e.user_id = p_user_id
    and e.slot_key = v_slot_key;

  if v_entry.id is null then
    raise exception 'vault secret missing' using errcode = 'P0002';
  end if;
  -- Asking for a use the secret was never scoped for is a bug, not a request.
  if not (v_action_key = any(v_entry.allowed_actions)) then
    raise exception 'vault_action_not_permitted' using errcode = '42501';
  end if;

  -- One open request per secret and action.
  update public.user_vault_permission_requests r
     set answered_at = now(), decision = 'denied'
   where r.user_id = p_user_id
     and r.slot_key = v_slot_key
     and r.action_key = v_action_key
     and r.answered_at is null;

  v_token := encode(gen_random_bytes(32), 'hex');
  v_expires := now() + make_interval(mins => v_ttl);

  insert into public.user_vault_permission_requests
    (id, user_id, slot_key, action_key, reason, token_hash, created_by, created_at, expires_at)
  values
    (v_id, p_user_id, v_slot_key, v_action_key, nullif(btrim(coalesce(p_reason, '')), ''),
     encode(digest(v_token, 'sha256'), 'hex'), p_created_by, now(), v_expires);

  return query select v_id, v_token, v_expires;
end;
$$;

revoke all on function public.suly_vault_request_permission_internal(uuid, text, text, text, integer, uuid)
  from public, anon, authenticated;

create or replace function public.suly_vault_request_permission(
  p_slot_key text,
  p_action_key text,
  p_reason text default null,
  p_ttl_minutes integer default 30
)
returns table (request_id uuid, request_token text, request_expires_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return query
    select r.request_id, r.request_token, r.request_expires_at
    from public.suly_vault_request_permission_internal(
      v_user, p_slot_key, p_action_key, p_reason, p_ttl_minutes, v_user
    ) r;
end;
$$;

create or replace function public.suly_service_vault_request_permission(
  p_user_id uuid,
  p_slot_key text,
  p_action_key text,
  p_reason text default null,
  p_ttl_minutes integer default 30
)
returns table (request_id uuid, request_token text, request_expires_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  return query
    select r.request_id, r.request_token, r.request_expires_at
    from public.suly_vault_request_permission_internal(
      p_user_id, p_slot_key, p_action_key, p_reason, p_ttl_minutes, null
    ) r;
end;
$$;

create or replace function public.suly_vault_preview_permission(p_token text)
returns table (
  slot_key text,
  label text,
  action_key text,
  reason text,
  expires_at timestamptz,
  request_state text,
  uses_count integer,
  max_uses integer
)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_user uuid := auth.uid();
  v_hash text;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_token is null or char_length(btrim(p_token)) < 32 then
    return;
  end if;
  v_hash := encode(digest(btrim(p_token), 'sha256'), 'hex');

  return query
    select r.slot_key,
           coalesce(e.label, r.slot_key),
           r.action_key,
           r.reason,
           r.expires_at,
           case
             when r.answered_at is not null then coalesce(r.decision, 'answered')
             when r.expires_at <= now() then 'expired'
             else 'open'
           end,
           coalesce(e.uses_count, 0),
           coalesce(e.max_uses, 0)
    from public.user_vault_permission_requests r
    left join public.user_vault_entries e
      on e.user_id = r.user_id and e.slot_key = r.slot_key
    where r.token_hash = v_hash
      and r.user_id = v_user;
end;
$$;

create or replace function public.suly_vault_answer_permission(p_token text, p_decision text)
returns table (
  grant_id uuid,
  scope text,
  uses_limit integer,
  expires_at timestamptz,
  decision text
)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_user uuid := auth.uid();
  v_hash text;
  v_decision text := lower(btrim(coalesce(p_decision, '')));
  v_request public.user_vault_permission_requests%rowtype;
  v_entry public.user_vault_entries%rowtype;
  v_grant_id uuid;
  v_limit integer;
  v_expires timestamptz;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if v_decision not in ('once', 'always', 'denied') then
    raise exception 'invalid decision' using errcode = '22023';
  end if;
  if p_token is null or char_length(btrim(p_token)) < 32 then
    raise exception 'invalid or expired permission link' using errcode = '22023';
  end if;

  v_hash := encode(digest(btrim(p_token), 'sha256'), 'hex');

  -- Answering consumes the request in the same statement that validates it, so
  -- a link cannot be answered twice or after it expired.
  update public.user_vault_permission_requests r
     set answered_at = now(), decision = v_decision
   where r.token_hash = v_hash
     and r.user_id = v_user
     and r.answered_at is null
     and r.expires_at > now()
  returning * into v_request;

  if v_request.id is null then
    raise exception 'invalid or expired permission link' using errcode = '22023';
  end if;

  if v_decision = 'denied' then
    return query select null::uuid, null::text, null::integer, null::timestamptz, v_decision;
    return;
  end if;

  select * into v_entry
  from public.user_vault_entries e
  where e.user_id = v_user
    and e.slot_key = v_request.slot_key;

  if v_entry.id is null then
    raise exception 'vault secret missing' using errcode = 'P0002';
  end if;
  if not (v_request.action_key = any(v_entry.allowed_actions)) then
    raise exception 'vault_action_not_permitted' using errcode = '42501';
  end if;

  -- A new answer replaces the previous permission for the same secret and
  -- action, so "allow once" after "allow always" narrows rather than stacks.
  update public.user_vault_grants g
     set status = 'revoked', revoked_at = now()
   where g.user_id = v_user
     and g.slot_key = v_request.slot_key
     and g.action_key = v_request.action_key
     and g.status = 'active';

  if v_decision = 'once' then
    v_limit := 1;
    v_expires := now() + interval '15 minutes';
  else
    -- "Always" is not unlimited: it stops where the secret's own ceiling stops.
    v_limit := greatest(1, v_entry.max_uses - v_entry.uses_count);
    v_expires := null;
  end if;

  insert into public.user_vault_grants
    (user_id, slot_key, action_key, scope, uses_limit, uses_count, status, expires_at, request_id)
  values
    (v_user, v_request.slot_key, v_request.action_key, v_decision, v_limit, 0, 'active', v_expires, v_request.id)
  returning id into v_grant_id;

  update public.user_vault_permission_requests r
     set grant_id = v_grant_id
   where r.id = v_request.id;

  return query select v_grant_id, v_decision, v_limit, v_expires, v_decision;
end;
$$;

-- ---------------------------------------------------------------------------
-- The audit view: what was allowed, how far it was used, and revoking it
-- ---------------------------------------------------------------------------

create or replace function public.suly_vault_list_grants_self()
returns table (
  grant_id uuid,
  slot_key text,
  label text,
  action_key text,
  scope text,
  uses_count integer,
  uses_limit integer,
  effective_status text,
  created_at timestamptz,
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz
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
    select g.id, g.slot_key, coalesce(e.label, g.slot_key), g.action_key, g.scope,
           g.uses_count, g.uses_limit,
           case
             when g.status = 'revoked' then 'revoked'
             when g.status = 'active' and g.expires_at is not null and g.expires_at <= now() then 'expired'
             when g.status = 'active' and g.uses_count >= g.uses_limit then 'consumed'
             else g.status
           end,
           g.created_at, g.expires_at, g.last_used_at, g.revoked_at
    from public.user_vault_grants g
    left join public.user_vault_entries e
      on e.user_id = g.user_id and e.slot_key = g.slot_key
    where g.user_id = v_user
    order by g.created_at desc;
end;
$$;

create or replace function public.suly_vault_list_permission_requests_self()
returns table (
  request_id uuid,
  slot_key text,
  label text,
  action_key text,
  reason text,
  decision text,
  request_state text,
  created_at timestamptz,
  answered_at timestamptz,
  expires_at timestamptz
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
    select r.id, r.slot_key, coalesce(e.label, r.slot_key), r.action_key, r.reason,
           r.decision,
           case
             when r.answered_at is not null then coalesce(r.decision, 'answered')
             when r.expires_at <= now() then 'expired'
             else 'open'
           end,
           r.created_at, r.answered_at, r.expires_at
    from public.user_vault_permission_requests r
    left join public.user_vault_entries e
      on e.user_id = r.user_id and e.slot_key = r.slot_key
    where r.user_id = v_user
    order by r.created_at desc;
end;
$$;

create or replace function public.suly_vault_revoke_grant(p_grant_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
  v_count integer;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  update public.user_vault_grants g
     set status = 'revoked', revoked_at = now()
   where g.id = p_grant_id
     and g.user_id = v_user
     and g.status = 'active';
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

-- ---------------------------------------------------------------------------
-- The enforcement point
-- ---------------------------------------------------------------------------

create or replace function public.suly_service_vault_use_secret(
  p_user_id uuid,
  p_slot_key text,
  p_action_key text
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, vault
as $$
declare
  v_slot_key text := lower(btrim(coalesce(p_slot_key, '')));
  v_action_key text := lower(btrim(coalesce(p_action_key, '')));
  v_entry public.user_vault_entries%rowtype;
  v_grant public.user_vault_grants%rowtype;
  v_value text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_user_id is null or v_slot_key = '' or v_action_key = '' then
    raise exception 'invalid vault use' using errcode = '22023';
  end if;

  select * into v_entry
  from public.user_vault_entries e
  where e.user_id = p_user_id
    and e.slot_key = v_slot_key
  for update;

  if v_entry.id is null then
    raise exception 'vault_secret_missing' using errcode = 'P0002';
  end if;
  if not (v_action_key = any(v_entry.allowed_actions)) then
    raise exception 'vault_action_not_permitted' using errcode = '42501';
  end if;
  if v_entry.uses_count >= v_entry.max_uses then
    raise exception 'vault_usage_ceiling_reached' using errcode = '42501';
  end if;

  select * into v_grant
  from public.user_vault_grants g
  where g.user_id = p_user_id
    and g.slot_key = v_slot_key
    and g.action_key = v_action_key
    and g.status = 'active'
    and (g.expires_at is null or g.expires_at > now())
  order by g.created_at desc
  limit 1
  for update;

  if v_grant.id is null then
    raise exception 'vault_permission_required' using errcode = '42501';
  end if;
  if v_grant.uses_count >= v_grant.uses_limit then
    update public.user_vault_grants g set status = 'consumed' where g.id = v_grant.id;
    raise exception 'vault_permission_exhausted' using errcode = '42501';
  end if;

  update public.user_vault_grants g
     set uses_count = g.uses_count + 1,
         last_used_at = now(),
         status = case when g.uses_count + 1 >= g.uses_limit then 'consumed' else g.status end
   where g.id = v_grant.id;

  update public.user_vault_entries e
     set uses_count = e.uses_count + 1,
         last_used_at = now()
   where e.id = v_entry.id;

  select d.decrypted_secret into v_value
  from vault.decrypted_secrets d
  where d.id = v_entry.vault_secret_id;

  if v_value is null then
    raise exception 'vault_secret_missing' using errcode = 'P0002';
  end if;

  return v_value;
end;
$$;

create or replace function public.suly_service_vault_list_grants(p_user_id uuid)
returns table (
  grant_id uuid,
  slot_key text,
  label text,
  action_key text,
  scope text,
  uses_count integer,
  uses_limit integer,
  effective_status text,
  created_at timestamptz,
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  return query
    select g.id, g.slot_key, coalesce(e.label, g.slot_key), g.action_key, g.scope,
           g.uses_count, g.uses_limit,
           case
             when g.status = 'revoked' then 'revoked'
             when g.status = 'active' and g.expires_at is not null and g.expires_at <= now() then 'expired'
             when g.status = 'active' and g.uses_count >= g.uses_limit then 'consumed'
             else g.status
           end,
           g.created_at, g.expires_at, g.last_used_at, g.revoked_at
    from public.user_vault_grants g
    left join public.user_vault_entries e
      on e.user_id = g.user_id and e.slot_key = g.slot_key
    where g.user_id = p_user_id
    order by g.created_at desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on function public.suly_vault_request_permission(text, text, text, integer) from public, anon, authenticated;
revoke all on function public.suly_vault_preview_permission(text) from public, anon, authenticated;
revoke all on function public.suly_vault_answer_permission(text, text) from public, anon, authenticated;
revoke all on function public.suly_vault_list_grants_self() from public, anon, authenticated;
revoke all on function public.suly_vault_list_permission_requests_self() from public, anon, authenticated;
revoke all on function public.suly_vault_revoke_grant(uuid) from public, anon, authenticated;
revoke all on function public.suly_service_vault_request_permission(uuid, text, text, text, integer) from public, anon, authenticated;
revoke all on function public.suly_service_vault_use_secret(uuid, text, text) from public, anon, authenticated;
revoke all on function public.suly_service_vault_list_grants(uuid) from public, anon, authenticated;

grant execute on function public.suly_vault_request_permission(text, text, text, integer) to authenticated;
grant execute on function public.suly_vault_preview_permission(text) to authenticated;
grant execute on function public.suly_vault_answer_permission(text, text) to authenticated;
grant execute on function public.suly_vault_list_grants_self() to authenticated;
grant execute on function public.suly_vault_list_permission_requests_self() to authenticated;
grant execute on function public.suly_vault_revoke_grant(uuid) to authenticated;

grant execute on function public.suly_service_vault_request_permission(uuid, text, text, text, integer) to service_role;
grant execute on function public.suly_service_vault_use_secret(uuid, text, text) to service_role;
grant execute on function public.suly_service_vault_list_grants(uuid) to service_role;

commit;
