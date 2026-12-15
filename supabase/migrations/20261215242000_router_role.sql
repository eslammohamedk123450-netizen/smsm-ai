-- A router role that can do the router's work and cannot reach the vault.
--
-- The router runs as service_role today, which is BYPASSRLS, and it holds the vault's grant because
-- service_role holds it. Every edge function boots with SUPABASE_SERVICE_ROLE_KEY, so the bulk read is
-- available to the deployed function and not only to a lane.
--
-- Why this is not "service_role without BYPASSRLS": measured on the live project across the router's
-- own 55 tables, all 55 have RLS on, 21 have a policy that matches auth.uid(), and 18 have no policy
-- at all. A router role without BYPASSRLS would read zero rows on every one of them - chat would look
-- like data loss rather than a permission problem. The property that protects the vault here is the
-- schema privilege, not RLS.
--
-- So suly_router gets:
--   * the same table privileges service_role holds, mirrored from the live ACL rather than typed out
--     from a list of imports - a hardcoded list is wrong the first time a table is added;
--   * BYPASSRLS, so policies written for a person do not silently return nothing to the router;
--   * no USAGE on schema vault, and no privilege of any kind on vault.secrets.
--
-- And the functions that read the vault: twelve of them are SECURITY DEFINER and run as postgres, so
-- the schema privilege does not stop them - the router could call one and get a value. Two of the
-- twelve take a caller-supplied secret identity and are therefore a door around the privilege:
--
--   nova_read_api_secret(p_secret_id uuid)      reads ANY secret by id
--   nova_store_api_secret(p_name text, p_secret text)  writes a secret under any name
--
-- EXECUTE on those is granted to PUBLIC by default, so revoking it from suly_router alone would do
-- nothing. They are revoked from PUBLIC and granted back to the roles that use them, and suly_router
-- is not among them.
--
-- The other ten keep their grants: each fixes which secret it reads in its own body - a config row, a
-- provider and model, a named integration - so the caller cannot name an arbitrary one.
--
-- Rollback: supabase/rollbacks/20261215220000_router_role_rollback.sql

begin;

do $role$
begin
  if not exists (select 1 from pg_roles where rolname = 'suly_router') then
    create role suly_router nologin bypassrls noinherit;
  end if;
end;
$role$;

grant usage on schema public to suly_router;
grant suly_router to authenticator;

-- Mirror the table privileges service_role holds, from the live catalogue.
do $mirror$
declare
  r record;
begin
  for r in
    select c.oid, c.relname,
           has_table_privilege('service_role', c.oid, 'select') as can_select,
           has_table_privilege('service_role', c.oid, 'insert') as can_insert,
           has_table_privilege('service_role', c.oid, 'update') as can_update,
           has_table_privilege('service_role', c.oid, 'delete') as can_delete
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
  loop
    if r.can_select then execute format('grant select on public.%I to suly_router', r.relname); end if;
    if r.can_insert then execute format('grant insert on public.%I to suly_router', r.relname); end if;
    if r.can_update then execute format('grant update on public.%I to suly_router', r.relname); end if;
    if r.can_delete then execute format('grant delete on public.%I to suly_router', r.relname); end if;
  end loop;
end;
$mirror$;

-- The vault is not reachable by this role, whatever the mirror above found.
revoke all on schema vault from suly_router;
revoke all on vault.secrets from suly_router;

-- The two functions whose caller names the secret. PUBLIC holds EXECUTE on both, so the revoke has to
-- start there or it does nothing.
revoke execute on function public.nova_read_api_secret(uuid) from public;
revoke execute on function public.nova_store_api_secret(text, text) from public;
revoke execute on function public.nova_read_api_secret(uuid) from suly_router, anon, authenticated;
revoke execute on function public.nova_store_api_secret(text, text) from suly_router, anon, authenticated;
grant execute on function public.nova_read_api_secret(uuid) to service_role;
grant execute on function public.nova_store_api_secret(text, text) to service_role;

do $assert$
begin
  if has_schema_privilege('suly_router', 'vault', 'usage') then
    raise exception 'suly_router can use schema vault';
  end if;
  if has_table_privilege('suly_router', 'vault.secrets', 'select') then
    raise exception 'suly_router can read vault.secrets';
  end if;
  if has_function_privilege('suly_router', 'public.nova_read_api_secret(uuid)', 'execute') then
    raise exception 'suly_router can name an arbitrary secret to read';
  end if;
  if has_function_privilege('suly_router', 'public.nova_store_api_secret(text, text)', 'execute') then
    raise exception 'suly_router can name an arbitrary secret to write';
  end if;
  if not has_function_privilege('service_role', 'public.nova_read_api_secret(uuid)', 'execute') then
    raise exception 'service_role lost the secret reader, which would break the nova path';
  end if;
end;
$assert$;

commit;
