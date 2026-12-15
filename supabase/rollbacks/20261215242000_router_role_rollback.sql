-- Rollback for 20261215220000_router_role.
--
-- Drops the router role and puts EXECUTE on the two secret-naming functions back where it was: PUBLIC,
-- which is the default every function in this schema carries. Running this restores the state where
-- anything holding the service key - including the deployed router - can read the whole vault.

begin;

revoke execute on function public.nova_read_api_secret(uuid) from service_role;
revoke execute on function public.nova_store_api_secret(text, text) from service_role;
grant execute on function public.nova_read_api_secret(uuid) to public;
grant execute on function public.nova_store_api_secret(text, text) to public;

revoke suly_router from authenticator;
drop owned by suly_router;

do $role$
begin
  if exists (select 1 from pg_roles where rolname = 'suly_router') then
    drop role suly_router;
  end if;
end;
$role$;

commit;
