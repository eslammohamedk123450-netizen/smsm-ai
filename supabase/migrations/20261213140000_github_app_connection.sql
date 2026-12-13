-- Our own GitHub connection: a GitHub App owned by the person, installed on the repositories he
-- ticks, authorized by him, and used by the GitHub skills instead of a vendor-hosted connection.
--
-- Three things live here and nothing else does:
--   * the app registration itself - ids in the table, every secret in Supabase Vault;
--   * a one-time state row per handshake, so a code that arrives at our callback is one we asked for;
--   * one active connection per person, whose access token is in Vault and whose revocation is a
--     row update plus a real revoke at GitHub, never a silent delete.
--
-- No `begin;` and no `commit;` in this file on purpose: the runner owns the transaction. A trailing
-- `commit;` turns a validation that meant to roll back into a deploy, which is exactly what happened
-- the first time this file was checked against the database.

create table if not exists public.github_app (
  id boolean primary key default true check (id = true),
  app_id text,
  slug text,
  client_id text,
  client_secret_vault_id uuid,
  private_key_vault_id uuid,
  webhook_secret_vault_id uuid,
  registered_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.github_app is
  'The Solina GitHub App registration. Only public ids live here; the client secret, private key and webhook secret live in Supabase Vault.';

create table if not exists public.github_connect_states (
  state text primary key,
  kind text not null check (kind in ('app_manifest', 'connect')),
  user_id uuid references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  expires_at timestamptz not null default (now() + interval '15 minutes')
);

comment on table public.github_connect_states is
  'One row per GitHub handshake we started. A code that comes back with a state we cannot claim is not ours.';

create table if not exists public.github_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  github_user_id text not null,
  login text not null,
  access_token_vault_id uuid not null,
  refresh_token_vault_id uuid,
  token_expires_at timestamptz,
  installation_id text,
  permissions jsonb not null default '{}'::jsonb,
  status text not null default 'active' check (status in ('active', 'revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revoked_at timestamptz
);

comment on table public.github_connections is
  'One GitHub connection per person. The access token is only in Supabase Vault; this row holds the reference, the GitHub login and the installation it belongs to.';

create unique index if not exists github_connections_one_active
  on public.github_connections (user_id) where status = 'active';
create index if not exists github_connections_installation
  on public.github_connections (installation_id);

create or replace function public.suly_github_state_create(p_kind text, p_user_id uuid default null)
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
  if p_kind is null or p_kind not in ('app_manifest', 'connect') then
    raise exception 'invalid state kind' using errcode = '22023';
  end if;

  delete from public.github_connect_states where expires_at < now() - interval '1 day';

  v_state := encode(gen_random_bytes(24), 'hex');
  insert into public.github_connect_states (state, kind, user_id) values (v_state, p_kind, p_user_id);
  return v_state;
end;
$$;

create or replace function public.suly_github_state_claim(p_state text, p_kind text)
returns table (ok boolean, reason text, user_id uuid)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid;
  v_claimed timestamptz;
  v_expires timestamptz;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  select s.user_id, s.claimed_at, s.expires_at
    into v_user, v_claimed, v_expires
  from public.github_connect_states s
  where s.state = p_state and s.kind = p_kind;

  if not found then
    return query select false, 'unknown'::text, null::uuid;
    return;
  end if;
  if v_claimed is not null then
    return query select false, 'used'::text, null::uuid;
    return;
  end if;
  if v_expires <= now() then
    return query select false, 'expired'::text, null::uuid;
    return;
  end if;

  update public.github_connect_states set claimed_at = now() where state = p_state;
  return query select true, 'ok'::text, v_user;
end;
$$;

create or replace function public.suly_github_app_store(
  p_app_id text,
  p_slug text,
  p_client_id text,
  p_client_secret text,
  p_private_key text,
  p_webhook_secret text,
  p_registered_by uuid default null
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, vault
as $$
declare
  v_row public.github_app%rowtype;
  v_secret uuid;
  v_key uuid;
  v_hook uuid;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_app_id is null or btrim(p_app_id) = '' or p_client_id is null or btrim(p_client_id) = ''
     or p_client_secret is null or btrim(p_client_secret) = '' or p_private_key is null or btrim(p_private_key) = '' then
    raise exception 'incomplete app registration' using errcode = '22023';
  end if;

  select * into v_row from public.github_app where id = true for update;

  if v_row.client_secret_vault_id is null then
    v_secret := vault.create_secret(btrim(p_client_secret), 'suly-github-app-client-secret', 'GitHub App client secret; never expose to browser clients');
  else
    perform vault.update_secret(v_row.client_secret_vault_id, btrim(p_client_secret), null, null, null);
    v_secret := v_row.client_secret_vault_id;
  end if;

  if v_row.private_key_vault_id is null then
    v_key := vault.create_secret(btrim(p_private_key), 'suly-github-app-private-key', 'GitHub App private key (PEM); never expose to browser clients');
  else
    perform vault.update_secret(v_row.private_key_vault_id, btrim(p_private_key), null, null, null);
    v_key := v_row.private_key_vault_id;
  end if;

  if p_webhook_secret is not null and btrim(p_webhook_secret) <> '' then
    if v_row.webhook_secret_vault_id is null then
      v_hook := vault.create_secret(btrim(p_webhook_secret), 'suly-github-app-webhook-secret', 'GitHub App webhook secret; never expose to browser clients');
    else
      perform vault.update_secret(v_row.webhook_secret_vault_id, btrim(p_webhook_secret), null, null, null);
      v_hook := v_row.webhook_secret_vault_id;
    end if;
  else
    v_hook := v_row.webhook_secret_vault_id;
  end if;

  insert into public.github_app (id, app_id, slug, client_id, client_secret_vault_id, private_key_vault_id, webhook_secret_vault_id, registered_by, updated_at)
  values (true, btrim(p_app_id), nullif(btrim(coalesce(p_slug, '')), ''), btrim(p_client_id), v_secret, v_key, v_hook, p_registered_by, now())
  on conflict (id) do update set
    app_id = excluded.app_id,
    slug = excluded.slug,
    client_id = excluded.client_id,
    client_secret_vault_id = excluded.client_secret_vault_id,
    private_key_vault_id = excluded.private_key_vault_id,
    webhook_secret_vault_id = excluded.webhook_secret_vault_id,
    registered_by = excluded.registered_by,
    updated_at = excluded.updated_at;
end;
$$;

create or replace function public.suly_github_app_config()
returns table (
  configured boolean,
  app_id text,
  slug text,
  client_id text,
  client_secret text,
  private_key text,
  webhook_secret text
)
language plpgsql
security definer
stable
set search_path = pg_catalog, public, vault
as $$
declare
  v_row public.github_app%rowtype;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  select * into v_row from public.github_app where id = true;
  if not found or v_row.client_id is null then
    return query select false, null::text, null::text, null::text, null::text, null::text, null::text;
    return;
  end if;

  return query
    select true,
           v_row.app_id,
           v_row.slug,
           v_row.client_id,
           (select decrypted_secret from vault.decrypted_secrets where id = v_row.client_secret_vault_id),
           (select decrypted_secret from vault.decrypted_secrets where id = v_row.private_key_vault_id),
           (select decrypted_secret from vault.decrypted_secrets where id = v_row.webhook_secret_vault_id);
end;
$$;

create or replace function public.suly_github_connection_save(
  p_user_id uuid,
  p_github_user_id text,
  p_login text,
  p_access_token text,
  p_refresh_token text default null,
  p_token_expires_at timestamptz default null,
  p_installation_id text default null,
  p_permissions jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, vault
as $$
declare
  v_row public.github_connections%rowtype;
  v_token uuid;
  v_refresh uuid;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_access_token is null or btrim(p_access_token) = '' then
    raise exception 'missing connection details' using errcode = '22023';
  end if;

  select * into v_row from public.github_connections where user_id = p_user_id and status = 'active' for update;

  if found then
    perform vault.update_secret(v_row.access_token_vault_id, btrim(p_access_token), null, null, null);
    v_token := v_row.access_token_vault_id;
    v_refresh := v_row.refresh_token_vault_id;
    if p_refresh_token is not null and btrim(p_refresh_token) <> '' then
      if v_refresh is null then
        v_refresh := vault.create_secret(btrim(p_refresh_token), 'suly-github-refresh-token-' || p_user_id::text, 'GitHub user refresh token; never expose to browser clients');
      else
        perform vault.update_secret(v_refresh, btrim(p_refresh_token), null, null, null);
      end if;
    end if;

    update public.github_connections set
      github_user_id = btrim(p_github_user_id),
      login = btrim(p_login),
      refresh_token_vault_id = v_refresh,
      token_expires_at = p_token_expires_at,
      installation_id = coalesce(nullif(btrim(coalesce(p_installation_id, '')), ''), installation_id),
      permissions = coalesce(p_permissions, '{}'::jsonb),
      updated_at = now()
    where id = v_row.id;
    return;
  end if;

  v_token := vault.create_secret(btrim(p_access_token), 'suly-github-access-token-' || p_user_id::text, 'GitHub user access token; never expose to browser clients');
  if p_refresh_token is not null and btrim(p_refresh_token) <> '' then
    v_refresh := vault.create_secret(btrim(p_refresh_token), 'suly-github-refresh-token-' || p_user_id::text, 'GitHub user refresh token; never expose to browser clients');
  end if;

  insert into public.github_connections (user_id, github_user_id, login, access_token_vault_id, refresh_token_vault_id, token_expires_at, installation_id, permissions)
  values (p_user_id, btrim(p_github_user_id), btrim(p_login), v_token, v_refresh, p_token_expires_at, nullif(btrim(coalesce(p_installation_id, '')), ''), coalesce(p_permissions, '{}'::jsonb));
end;
$$;

create or replace function public.suly_github_connection_status(p_user_id uuid)
returns table (connected boolean, login text, installation_id text, connected_at timestamptz)
language plpgsql
security definer
stable
set search_path = pg_catalog, public
as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  return query
    select true, c.login, c.installation_id, c.created_at
    from public.github_connections c
    where c.user_id = p_user_id and c.status = 'active'
    limit 1;
end;
$$;

create or replace function public.suly_github_connection_read(p_user_id uuid)
returns table (
  connected boolean,
  login text,
  github_user_id text,
  access_token text,
  installation_id text,
  token_expires_at timestamptz,
  permissions jsonb
)
language plpgsql
security definer
stable
set search_path = pg_catalog, public, vault
as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  return query
    select true, c.login, c.github_user_id,
           (select decrypted_secret from vault.decrypted_secrets where id = c.access_token_vault_id),
           c.installation_id, c.token_expires_at, c.permissions
    from public.github_connections c
    where c.user_id = p_user_id and c.status = 'active'
    limit 1;
end;
$$;

create or replace function public.suly_github_connection_mark_revoked(p_user_id uuid)
returns table (revoked boolean)
language plpgsql
security definer
set search_path = pg_catalog, public, vault
as $$
declare
  v_row public.github_connections%rowtype;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  select * into v_row from public.github_connections where user_id = p_user_id and status = 'active' for update;
  if not found then
    return query select false;
    return;
  end if;

  update public.github_connections set status = 'revoked', revoked_at = now(), updated_at = now() where id = v_row.id;

  delete from vault.secrets where id = v_row.access_token_vault_id;
  if v_row.refresh_token_vault_id is not null then
    delete from vault.secrets where id = v_row.refresh_token_vault_id;
  end if;

  return query select true;
end;
$$;

revoke all on table public.github_app from public, anon, authenticated;
revoke all on table public.github_connect_states from public, anon, authenticated;
revoke all on table public.github_connections from public, anon, authenticated;

revoke all on function public.suly_github_state_create(text, uuid) from public, anon, authenticated;
revoke all on function public.suly_github_state_claim(text, text) from public, anon, authenticated;
revoke all on function public.suly_github_app_store(text, text, text, text, text, text, uuid) from public, anon, authenticated;
revoke all on function public.suly_github_app_config() from public, anon, authenticated;
revoke all on function public.suly_github_connection_save(uuid, text, text, text, text, timestamptz, text, jsonb) from public, anon, authenticated;
revoke all on function public.suly_github_connection_status(uuid) from public, anon, authenticated;
revoke all on function public.suly_github_connection_read(uuid) from public, anon, authenticated;
revoke all on function public.suly_github_connection_mark_revoked(uuid) from public, anon, authenticated;

grant execute on function public.suly_github_state_create(text, uuid) to service_role;
grant execute on function public.suly_github_state_claim(text, text) to service_role;
grant execute on function public.suly_github_app_store(text, text, text, text, text, text, uuid) to service_role;
grant execute on function public.suly_github_app_config() to service_role;
grant execute on function public.suly_github_connection_save(uuid, text, text, text, text, timestamptz, text, jsonb) to service_role;
grant execute on function public.suly_github_connection_status(uuid) to service_role;
grant execute on function public.suly_github_connection_read(uuid) to service_role;
grant execute on function public.suly_github_connection_mark_revoked(uuid) to service_role;
