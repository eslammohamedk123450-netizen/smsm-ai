-- LOCAL TEST SCAFFOLDING ONLY. Never apply this file to a Supabase project.
--
-- It recreates the pieces a real Supabase database already provides, so the
-- user secret vault migration and its regression test can run against a bare
-- PostgreSQL instance (CI service container, or a throwaway local cluster):
--   * the anon / authenticated / service_role roles
--   * auth.users plus auth.uid() and auth.role(), reading the same JWT claim
--     settings PostgREST sets
--   * a minimal stand-in for the Supabase Vault extension (schema vault with
--     create_secret / update_secret / decrypted_secrets, service_role-only)
--   * two throwaway users for the isolation proof

create schema if not exists extensions;

-- Real pgcrypto where it is installed (a CI container built from the Postgres
-- image has it). Where it is missing, plain stand-ins keep the vault's token
-- hashing logic exercisable: a deterministic digest and random bytes, with no
-- claim to being cryptographic. Production always uses the real extension,
-- which migration 013 installs into this same schema.
do $pgcrypto$
begin
  begin
    create extension if not exists pgcrypto with schema extensions;
  exception
    when others then
      execute $ddl$
        create or replace function extensions.digest(data text, method text)
        returns bytea language sql immutable
        as $fn$ select decode(md5(data), 'hex') $fn$
      $ddl$;
      execute $ddl$
        create or replace function extensions.gen_random_bytes(n integer)
        returns bytea language sql volatile
        as $fn$
          select decode(string_agg(md5(random()::text || clock_timestamp()::text), ''), 'hex')
          from generate_series(1, greatest(1, (n + 15) / 16))
        $fn$
      $ddl$;
  end;
end;
$pgcrypto$;

do $roles$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end;
$roles$;

grant usage on schema public to anon, authenticated, service_role;
grant usage on schema extensions to anon, authenticated, service_role;

create schema if not exists auth;
grant usage on schema auth to anon, authenticated, service_role;

create table if not exists auth.users (
  id uuid primary key,
  email text,
  created_at timestamptz not null default now()
);

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
  )::uuid
$$;

create or replace function auth.role()
returns text
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  )
$$;

grant execute on function auth.uid() to anon, authenticated, service_role;
grant execute on function auth.role() to anon, authenticated, service_role;

create schema if not exists vault;
revoke all on schema vault from public;
grant usage on schema vault to service_role;

create table if not exists vault.secrets (
  id uuid primary key default gen_random_uuid(),
  name text unique,
  description text,
  secret text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);

create or replace view vault.decrypted_secrets as
  select id, name, description, secret as decrypted_secret, created_at, updated_at
  from vault.secrets;

create or replace function vault.create_secret(
  new_secret text,
  new_name text default null,
  new_description text default null
)
returns uuid
language plpgsql
security definer
set search_path = vault, pg_catalog
as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into vault.secrets (id, name, description, secret)
  values (v_id, new_name, new_description, new_secret);
  return v_id;
end;
$$;

create or replace function vault.update_secret(
  secret_id uuid,
  new_secret text,
  new_name text default null,
  new_description text default null,
  new_key_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = vault, pg_catalog
as $$
begin
  update vault.secrets
     set secret = new_secret,
         name = coalesce(new_name, name),
         description = coalesce(new_description, description),
         updated_at = now()
   where id = secret_id;
end;
$$;

revoke all on all tables in schema vault from public, anon, authenticated;
revoke all on all functions in schema vault from public, anon, authenticated;
grant select on vault.decrypted_secrets to service_role;

insert into auth.users (id, email, created_at)
values
  ('11111111-1111-4111-8111-111111111111', 'vault-one@example.test', now() - interval '2 days'),
  ('22222222-2222-4222-8222-222222222222', 'vault-two@example.test', now() - interval '1 day')
on conflict (id) do nothing;
