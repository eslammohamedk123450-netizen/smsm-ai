-- Supabase, connected the way he asked for: a button, not a pasted token.
--
-- The shape is the same one GitHub already uses and the same rule applies to both: the app
-- registration's public ids live in a table, every secret lives in Supabase Vault, one state row per
-- handshake so a code that comes back is one we asked for, and one active connection per person whose
-- access and refresh tokens are only in the vault.
--
-- Three things this migration deliberately does not do:
--   * it does not store the client secret anywhere a browser can read it;
--   * it does not accept a user id from a caller - every write is service-role only, and the two
--     functions a signed-in page may call read auth.uid() themselves;
--   * it does not delete a connection row on disconnect. Revoking marks it revoked after the tokens
--     are dead at Supabase, so a row can never say "revoked" about access that still works.
--
-- No `begin;` and no `commit;`: the runner owns the transaction.

create table if not exists public.supabase_oauth_app (
  id boolean primary key default true check (id = true),
  client_id text,
  client_secret_vault_id uuid,
  redirect_uri text,
  registered_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.supabase_oauth_app is
  'The Solina Supabase OAuth app registration. Public ids only; the client secret lives in Supabase Vault.';

create table if not exists public.supabase_oauth_states (
  state text primary key,
  user_id uuid references auth.users(id) on delete cascade,
  code_verifier text not null,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  expires_at timestamptz not null default (now() + interval '15 minutes')
);

comment on table public.supabase_oauth_states is
  'One row per Supabase handshake we started, with the PKCE verifier for that handshake only.';

create table if not exists public.supabase_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  access_token_vault_id uuid not null,
  refresh_token_vault_id uuid,
  token_expires_at timestamptz,
  scope text,
  project_refs jsonb,
  status text not null default 'active' check (status in ('active', 'revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revoked_at timestamptz
);

comment on table public.supabase_connections is
  'One Supabase connection per person. Access and refresh tokens are only in Supabase Vault; project_refs is what the grant covers, null meaning every project in the organization.';

create unique index if not exists supabase_connections_one_active
  on public.supabase_connections (user_id) where status = 'active';

-- ---------------------------------------------------------------------------
-- The app registration
-- ---------------------------------------------------------------------------

create or replace function public.suly_supabase_app_store(
  p_client_id text,
  p_client_secret text,
  p_redirect_uri text,
  p_registered_by uuid default null
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, vault
as $$
declare
  v_row public.supabase_oauth_app%rowtype;
  v_secret uuid;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_client_id is null or btrim(p_client_id) = '' or p_client_secret is null or btrim(p_client_secret) = ''
     or p_redirect_uri is null or btrim(p_redirect_uri) = '' then
    raise exception 'incomplete app registration' using errcode = '22023';
  end if;

  select * into v_row from public.supabase_oauth_app where id = true for update;

  if v_row.client_secret_vault_id is null then
    v_secret := vault.create_secret(btrim(p_client_secret), 'suly-supabase-oauth-client-secret', 'Supabase OAuth client secret; never expose to browser clients');
  else
    perform vault.update_secret(v_row.client_secret_vault_id, btrim(p_client_secret), null, null, null);
    v_secret := v_row.client_secret_vault_id;
  end if;

  insert into public.supabase_oauth_app (id, client_id, client_secret_vault_id, redirect_uri, registered_by, updated_at)
  values (true, btrim(p_client_id), v_secret, btrim(p_redirect_uri), p_registered_by, now())
  on conflict (id) do update set
    client_id = excluded.client_id,
    client_secret_vault_id = excluded.client_secret_vault_id,
    redirect_uri = excluded.redirect_uri,
    registered_by = excluded.registered_by,
    updated_at = excluded.updated_at;
end;
$$;

create or replace function public.suly_supabase_app_config()
returns table (configured boolean, client_id text, client_secret text, redirect_uri text)
language plpgsql
security definer
stable
set search_path = pg_catalog, public, vault
as $$
declare
  v_row public.supabase_oauth_app%rowtype;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  select * into v_row from public.supabase_oauth_app where id = true;
  if not found or v_row.client_id is null then
    return query select false, null::text, null::text, null::text;
    return;
  end if;

  return query
    select true,
           v_row.client_id,
           (select decrypted_secret from vault.decrypted_secrets where id = v_row.client_secret_vault_id),
           v_row.redirect_uri;
end;
$$;

-- ---------------------------------------------------------------------------
-- The handshake
-- ---------------------------------------------------------------------------

create or replace function public.suly_supabase_state_create(p_user_id uuid, p_code_verifier text)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_state text;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_code_verifier is null or btrim(p_code_verifier) = '' then
    raise exception 'missing handshake details' using errcode = '22023';
  end if;

  delete from public.supabase_oauth_states where expires_at < now() - interval '1 day';

  v_state := encode(gen_random_bytes(24), 'hex');
  insert into public.supabase_oauth_states (state, user_id, code_verifier) values (v_state, p_user_id, btrim(p_code_verifier));
  return v_state;
end;
$$;

create or replace function public.suly_supabase_state_claim(p_state text)
returns table (ok boolean, reason text, user_id uuid, code_verifier text)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid;
  v_verifier text;
  v_claimed timestamptz;
  v_expires timestamptz;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  select s.user_id, s.code_verifier, s.claimed_at, s.expires_at
    into v_user, v_verifier, v_claimed, v_expires
  from public.supabase_oauth_states s
  where s.state = p_state;

  if not found then
    return query select false, 'unknown'::text, null::uuid, null::text;
    return;
  end if;
  if v_claimed is not null then
    return query select false, 'used'::text, null::uuid, null::text;
    return;
  end if;
  if v_expires <= now() then
    return query select false, 'expired'::text, null::uuid, null::text;
    return;
  end if;

  update public.supabase_oauth_states set claimed_at = now() where state = p_state;
  return query select true, 'ok'::text, v_user, v_verifier;
end;
$$;

-- ---------------------------------------------------------------------------
-- The connection
-- ---------------------------------------------------------------------------

create or replace function public.suly_supabase_connection_save(
  p_user_id uuid,
  p_access_token text,
  p_refresh_token text default null,
  p_token_expires_at timestamptz default null,
  p_scope text default null,
  p_project_refs jsonb default null
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, vault
as $$
declare
  v_row public.supabase_connections%rowtype;
  v_token uuid;
  v_refresh uuid;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_access_token is null or btrim(p_access_token) = '' then
    raise exception 'missing connection details' using errcode = '22023';
  end if;

  select * into v_row from public.supabase_connections where user_id = p_user_id and status = 'active' for update;

  if found then
    perform vault.update_secret(v_row.access_token_vault_id, btrim(p_access_token), null, null, null);
    v_refresh := v_row.refresh_token_vault_id;
    if p_refresh_token is not null and btrim(p_refresh_token) <> '' then
      if v_refresh is null then
        v_refresh := vault.create_secret(btrim(p_refresh_token), 'suly-supabase-refresh-token-' || p_user_id::text, 'Supabase refresh token; never expose to browser clients');
      else
        perform vault.update_secret(v_refresh, btrim(p_refresh_token), null, null, null);
      end if;
    end if;

    update public.supabase_connections set
      refresh_token_vault_id = v_refresh,
      token_expires_at = p_token_expires_at,
      scope = coalesce(p_scope, scope),
      project_refs = coalesce(p_project_refs, project_refs),
      updated_at = now()
    where id = v_row.id;
    return;
  end if;

  v_token := vault.create_secret(btrim(p_access_token), 'suly-supabase-access-token-' || p_user_id::text, 'Supabase OAuth access token; never expose to browser clients');
  if p_refresh_token is not null and btrim(p_refresh_token) <> '' then
    v_refresh := vault.create_secret(btrim(p_refresh_token), 'suly-supabase-refresh-token-' || p_user_id::text, 'Supabase refresh token; never expose to browser clients');
  end if;

  insert into public.supabase_connections (user_id, access_token_vault_id, refresh_token_vault_id, token_expires_at, scope, project_refs)
  values (p_user_id, v_token, v_refresh, p_token_expires_at, p_scope, p_project_refs);
end;
$$;

create or replace function public.suly_supabase_connection_read(p_user_id uuid)
returns table (
  connected boolean,
  access_token text,
  refresh_token text,
  token_expires_at timestamptz,
  scope text,
  project_refs jsonb
)
language plpgsql
security definer
stable
set search_path = pg_catalog, public, vault
as $$
declare
  v_row public.supabase_connections%rowtype;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  select * into v_row from public.supabase_connections where user_id = p_user_id and status = 'active';
  if not found then
    return query select false, null::text, null::text, null::timestamptz, null::text, null::jsonb;
    return;
  end if;

  return query
    select true,
           (select decrypted_secret from vault.decrypted_secrets where id = v_row.access_token_vault_id),
           (select decrypted_secret from vault.decrypted_secrets where id = v_row.refresh_token_vault_id),
           v_row.token_expires_at,
           v_row.scope,
           v_row.project_refs;
end;
$$;

create or replace function public.suly_supabase_connection_mark_revoked(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_count integer;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  update public.supabase_connections
     set status = 'revoked', revoked_at = now(), updated_at = now()
   where user_id = p_user_id and status = 'active';
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

/** What the site may ask about itself: whether this person has a live Supabase connection. */
create or replace function public.suly_supabase_connection_status()
returns table (connected boolean, scope text, project_refs jsonb, connected_at timestamptz)
language plpgsql
security definer
stable
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  return query
    select true, c.scope, c.project_refs, c.created_at
    from public.supabase_connections c
    where c.user_id = v_user and c.status = 'active';
  if not found then
    return query select false, null::text, null::jsonb, null::timestamptz;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: nothing here is reachable except the two documented paths.
-- ---------------------------------------------------------------------------

revoke all on table public.supabase_oauth_app from public, anon, authenticated;
revoke all on table public.supabase_oauth_states from public, anon, authenticated;
revoke all on table public.supabase_connections from public, anon, authenticated;
grant all on table public.supabase_oauth_app to service_role;
grant all on table public.supabase_oauth_states to service_role;
grant all on table public.supabase_connections to service_role;

revoke all on function public.suly_supabase_app_store(text, text, text, uuid) from public, anon, authenticated;
revoke all on function public.suly_supabase_app_config() from public, anon, authenticated;
revoke all on function public.suly_supabase_state_create(uuid, text) from public, anon, authenticated;
revoke all on function public.suly_supabase_state_claim(text) from public, anon, authenticated;
revoke all on function public.suly_supabase_connection_save(uuid, text, text, timestamptz, text, jsonb) from public, anon, authenticated;
revoke all on function public.suly_supabase_connection_read(uuid) from public, anon, authenticated;
revoke all on function public.suly_supabase_connection_mark_revoked(uuid) from public, anon, authenticated;

grant execute on function public.suly_supabase_app_store(text, text, text, uuid) to service_role;
grant execute on function public.suly_supabase_app_config() to service_role;
grant execute on function public.suly_supabase_state_create(uuid, text) to service_role;
grant execute on function public.suly_supabase_state_claim(text) to service_role;
grant execute on function public.suly_supabase_connection_save(uuid, text, text, timestamptz, text, jsonb) to service_role;
grant execute on function public.suly_supabase_connection_read(uuid) to service_role;
grant execute on function public.suly_supabase_connection_mark_revoked(uuid) to service_role;

revoke all on function public.suly_supabase_connection_status() from public, anon;
grant execute on function public.suly_supabase_connection_status() to authenticated;
