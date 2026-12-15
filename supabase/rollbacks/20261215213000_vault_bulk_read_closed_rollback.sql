-- Rollback for 20261215213000_vault_bulk_read_closed.
--
-- Drops the lane reader and the lane role. There is no grant to restore: the migration could not
-- revoke service_role's SELECT on vault.secrets from this connection (the grant is held from
-- supabase_admin), so it never removed it.

begin;

revoke suly_lane from postgres;
revoke suly_lane from authenticator;

drop function if exists public.suly_lane_vault_secret(text);

revoke usage on schema public from suly_lane;

do $role$
begin
  if exists (select 1 from pg_roles where rolname = 'suly_lane') then
    drop role suly_lane;
  end if;
end;
$role$;

commit;
