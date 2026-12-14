-- One secret, read by name or id. Never the table.
--
-- The vault's values live in vault.secrets and are readable in clear through vault.decrypted_secrets.
-- Both tables are granted to service_role (acl: service_role=rd/supabase_admin), which is the key
-- every edge function and every lane holds, so "select * from vault.decrypted_secrets" prints every
-- secret in the project. That happened once, in a lane, honestly reported and contained.
--
-- The obvious fix - revoke SELECT from service_role - DOES NOT WORK HERE, and a migration that
-- pretends otherwise is worse than none. Both vault tables are owned by supabase_admin, the grant
-- was made by supabase_admin, and the role the SQL editor and every migration run as (postgres) is
-- not supabase_admin and is not a superuser, so its REVOKE is a no-op that raises only a warning.
-- Verified live: after the revoke, has_table_privilege('service_role','vault.decrypted_secrets',
-- 'select') still returned true, and pg_class.relacl still read service_role=rd/supabase_admin.
-- RLS cannot help either: service_role has BYPASSRLS.
--
-- What this migration does instead:
--   1. Gives the by-name and by-id readers, so the correct path is one call and returns one row.
--      A lane that needs a key stops needing the table at all.
--   2. Records the state it could not change, loudly, so nobody reads this file and believes the
--      table was locked.
--
-- What still has to happen outside a migration, for the parent to decide: lanes stop holding the
-- service key and use a role without vault privileges, or the grant is revoked from a supabase_admin
-- connection. Until one of those happens the property "give me everything fails" is NOT in force,
-- only the property "give me this one works".

begin;

create or replace function public.suly_vault_secret_by_id(p_secret_id uuid)
returns table (id uuid, name text, secret text)
language sql
security definer
set search_path = pg_catalog, vault
as $$
  select d.id, d.name, d.decrypted_secret
  from vault.decrypted_secrets d
  where p_secret_id is not null
    and d.id = p_secret_id
  limit 1;
$$;

create or replace function public.suly_vault_secret_by_name(p_name text)
returns table (id uuid, name text, secret text)
language sql
security definer
set search_path = pg_catalog, vault
as $$
  select d.id, d.name, d.decrypted_secret
  from vault.decrypted_secrets d
  where p_name is not null
    and char_length(p_name) between 1 and 200
    and d.name = p_name
  order by d.created_at desc
  limit 1;
$$;

comment on function public.suly_vault_secret_by_id(uuid) is
  'One secret by its vault id. Exact match only; there is no way to ask it for a list.';
comment on function public.suly_vault_secret_by_name(text) is
  'One secret by its exact vault name, newest first. Exact match only; there is no pattern argument, so it cannot be used to enumerate.';

revoke all on function public.suly_vault_secret_by_id(uuid) from public, anon, authenticated;
revoke all on function public.suly_vault_secret_by_name(text) from public, anon, authenticated;
grant execute on function public.suly_vault_secret_by_id(uuid) to service_role;
grant execute on function public.suly_vault_secret_by_name(text) to service_role;

do $$
begin
  if has_table_privilege('service_role', 'vault.decrypted_secrets', 'select') then
    raise warning 'service_role still holds SELECT on vault.decrypted_secrets (granted by supabase_admin, not revocable from postgres). Bulk reads by any lane holding the service key remain possible; the by-name readers are the supported path, and a lane role without vault privileges is the fix.';
  end if;
end $$;

commit;
