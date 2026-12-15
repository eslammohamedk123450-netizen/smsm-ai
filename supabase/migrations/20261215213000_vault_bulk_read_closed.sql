-- The vault stops being one select away from any lane, and lanes get a role that reads one secret.
--
-- Measured on the live project, not read from a migration:
--   service_role holds USAGE on schema vault and SELECT on vault.secrets (183 rows at the time of
--   writing), and it is a BYPASSRLS role, so no policy stands in front of that read. Every edge
--   function boots with SUPABASE_SERVICE_ROLE_KEY - ai-router at index.ts:873, telegram-webhook in
--   config.ts - so the bulk select is reachable at runtime by the router itself, not only by a lane
--   that happened to be handed the key.
--
-- What could NOT be done, and why it matters more than what could:
--
-- revoking SELECT on vault.secrets from service_role does nothing from this connection, and I checked
-- rather than assumed. The ACL is `supabase_admin=arwdDxtm/supabase_admin, postgres=r*d*D*x*/supabase_admin,
-- service_role=rd/supabase_admin` - the grant is held from supabase_admin, and the SQL editor runs as
-- postgres, which is not superuser and not the grantor, so its REVOKE is accepted and has no effect.
-- Measured: after `revoke select on vault.secrets from public, service_role`, a service_role session
-- still read all 183 rows. Closing that grant needs a superuser connection - the Management API with a
-- supabase_admin-capable token - and it is a separate act with a separate owner.
--
-- So this migration does the part that works from here, and the part that does not need that grant at
-- all:
--
-- A lane role, suly_lane, that holds no privilege on vault.secrets and can read exactly one secret by
-- its exact name through suly_lane_vault_secret(text). Exact means exact: no pattern, no prefix, no
-- limit clause, and a name that matches more than one row is refused rather than picking one. A
-- restriction that breaks the legitimate path gets worked around, so the legitimate path - read the
-- one key I need, by name - stays and is the only thing the role can do.
--
-- Moving lanes onto this role is what actually closes the hole: a lane on suly_lane cannot reach the
-- table however the grants above are set. That is a credentials change and it is not in this file.
--
-- What this does not do: it does not mint a token for suly_lane, and it does not change which role a
-- lane runs as today. That is a credentials change and it belongs to whoever rotates them. Until it
-- happens, the first change is what protects the vault from every path that holds the service key.
--
-- Rollback: supabase/rollbacks/20261215213000_vault_bulk_read_closed_rollback.sql

begin;

do $role$
begin
  if not exists (select 1 from pg_roles where rolname = 'suly_lane') then
    create role suly_lane nologin noinherit;
  end if;
end;
$role$;

grant usage on schema public to suly_lane;

-- authenticator is the role PostgREST connects as; it switches to the JWT's role claim on every
-- request. Without this membership a token carrying role=suly_lane is refused before the request
-- reaches the database, so the role would exist and nobody could use it.
grant suly_lane to authenticator;

-- Membership so a regression test can act as the lane. postgres already bypasses RLS and owns every
-- table here, so this adds no reach to it; it only makes the lane's reach testable.
grant suly_lane to postgres;

create or replace function public.suly_lane_vault_secret(p_name text)
returns text
language plpgsql
stable
security definer
set search_path = pg_catalog, public, vault
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_matches integer;
  v_value text;
begin
  if v_name = '' then
    raise exception 'secret_name_required' using errcode = '22023';
  end if;

  select count(*) into v_matches from vault.secrets s where s.name = v_name;
  if v_matches = 0 then
    raise exception 'secret_not_found' using errcode = 'P0002';
  end if;
  if v_matches > 1 then
    -- Refusing is the point: picking one of several would hand back a value nobody asked for.
    raise exception 'secret_name_not_unique' using errcode = 'P0001';
  end if;

  select s.secret into v_value from vault.secrets s where s.name = v_name;
  return v_value;
end;
$$;

revoke all on function public.suly_lane_vault_secret(text) from public, anon, authenticated, service_role;
grant execute on function public.suly_lane_vault_secret(text) to suly_lane;

do $assert$
begin
  if has_table_privilege('suly_lane', 'vault.secrets', 'select') then
    raise exception 'suly_lane can read vault.secrets in bulk';
  end if;
  if has_table_privilege('anon', 'vault.secrets', 'select')
     or has_table_privilege('authenticated', 'vault.secrets', 'select') then
    raise exception 'a client role can read vault.secrets';
  end if;
  if not has_function_privilege('suly_lane', 'public.suly_lane_vault_secret(text)', 'execute') then
    raise exception 'suly_lane cannot read a single secret by name, which breaks the legitimate path';
  end if;
  if has_function_privilege('authenticated', 'public.suly_lane_vault_secret(text)', 'execute')
     or has_function_privilege('anon', 'public.suly_lane_vault_secret(text)', 'execute') then
    raise exception 'a client role can call the lane secret reader';
  end if;
end;
$assert$;

commit;
