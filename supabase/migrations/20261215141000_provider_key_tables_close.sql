-- The provider key tables stop being readable by a client, and the two views move onto functions.
--
-- `ai_provider_keys`, `ai_provider_key_live` and `ai_provider_key_events` all grant SELECT to
-- `authenticated` (relacl `authenticated=r/postgres`; `anon` holds nothing). Each is protected by one
-- policy, `..._admin_read`, `using (public.suly_is_admin())`. So today a signed-in non-admin gets zero
-- rows - the policy holds - but the only thing between a client role and the provider key pointers is a
-- policy, and every other table in this project has been moved off that footing. A dropped policy, a
-- mistake in a later migration, or a policy that is widened by someone in a hurry puts the pointer
-- tables in front of any signed-in user.
--
-- This removes the grant, so there is nothing left to drop:
--   revoke select on the three tables from authenticated;
--
-- The two admin views read those tables with the invoker's privileges, so they would break the moment
-- the grant goes - the same 42501 that 20261215123000 fixed for a different reason. They move onto
-- SECURITY DEFINER functions instead:
--
--   suly_provider_key_rows()        returns setof public.suly_provider_key_status
--   suly_provider_key_switch_rows() returns setof public.suly_provider_key_switch_log
--
-- Both return `setof` the view they serve, so the column contract is the view's own type and cannot
-- drift from it, and both refuse to return anything unless the caller is an admin or a service_role
-- call. The views stay security_invoker and become `select * from <function>()`. A non-admin gets zero
-- rows, not an error, and a client role never holds a privilege on the tables.
--
-- Also in this window, hygiene rather than a fix: `suly_service_vault_use_secret` carries EXECUTE for
-- PUBLIC (`=X/postgres`) and refuses everyone but the service role in its own first statement. The
-- check is sound - no function reachable by a client sets `request.jwt.claims`, so a client cannot
-- manufacture the claim - but a function that checks its caller does not also need to be callable by
-- the world. Revoked from PUBLIC and anon, service_role kept.
--
-- Verified in a rolled-back transaction as four callers; the numbers are in the handoff.
--
-- Rollback: supabase/rollbacks/20261215141000_provider_key_tables_close_rollback.sql

begin;

create or replace function public.suly_provider_key_rows()
returns setof public.suly_provider_key_status
language sql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $$
  select
    k.provider_id,
    p.name,
    p.provider_type,
    k.id,
    k.label,
    k.account_hint,
    k.status,
    k.priority,
    k.models,
    coalesce(
      array_agg(l.model_identifier order by l.model_identifier) filter (where l.model_identifier is not null),
      '{}'::text[]
    ),
    k.last_probe_at,
    k.last_probe_status,
    k.last_probe_latency_ms,
    k.last_probe_model_count,
    k.last_error_code,
    k.last_error_at,
    k.cooldown_until,
    k.consecutive_failures
  from public.ai_provider_keys k
  join public.suly_provider_identity() p on p.id = k.provider_id
  left join public.ai_provider_key_live l on l.key_id = k.id
  where public.suly_is_admin()
     or coalesce((select auth.role()), '') = 'service_role'
     or current_setting('role', true) = 'service_role'
  group by
    k.provider_id, p.name, p.provider_type, k.id, k.label, k.account_hint, k.status,
    k.priority, k.models, k.last_probe_at, k.last_probe_status, k.last_probe_latency_ms,
    k.last_probe_model_count, k.last_error_code, k.last_error_at, k.cooldown_until,
    k.consecutive_failures;
$$;

create or replace function public.suly_provider_key_switch_rows()
returns setof public.suly_provider_key_switch_log
language sql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $$
  select
    e.id,
    e.created_at,
    p.name,
    e.model_identifier,
    e.event,
    e.reason_code,
    e.detail,
    fk.label,
    tk.label
  from public.ai_provider_key_events e
  join public.suly_provider_identity() p on p.id = e.provider_id
  left join public.ai_provider_keys fk on fk.id = e.from_key_id
  left join public.ai_provider_keys tk on tk.id = e.to_key_id
  where public.suly_is_admin()
     or coalesce((select auth.role()), '') = 'service_role'
     or current_setting('role', true) = 'service_role';
$$;

revoke all on function public.suly_provider_key_rows() from public, anon;
revoke all on function public.suly_provider_key_switch_rows() from public, anon;
grant execute on function public.suly_provider_key_rows() to authenticated, service_role;
grant execute on function public.suly_provider_key_switch_rows() to authenticated, service_role;

create or replace view public.suly_provider_key_status
with (security_invoker = true) as
select * from public.suly_provider_key_rows();

create or replace view public.suly_provider_key_switch_log
with (security_invoker = true) as
select * from public.suly_provider_key_switch_rows();

revoke select on public.ai_provider_keys from authenticated;
revoke select on public.ai_provider_key_live from authenticated;
revoke select on public.ai_provider_key_events from authenticated;

do $assert$
declare
  t text;
begin
  foreach t in array array['ai_provider_keys', 'ai_provider_key_live', 'ai_provider_key_events'] loop
    if has_table_privilege('authenticated', ('public.' || t)::regclass, 'select') then
      raise exception 'authenticated still holds SELECT on %', t;
    end if;
    if has_table_privilege('anon', ('public.' || t)::regclass, 'select') then
      raise exception 'anon holds SELECT on %', t;
    end if;
  end loop;
  if not has_table_privilege('service_role', 'public.ai_provider_keys', 'select') then
    raise exception 'service_role lost SELECT on ai_provider_keys, which would break the engine';
  end if;
end;
$assert$;

-- Signature-agnostic on purpose: the two vault functions are revoked by name, so a change to their
-- argument list does not turn this migration into a failure that gets "fixed" by deleting the revoke.
do $vault$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'suly_service_vault_use_secret%'
  loop
    execute format('revoke execute on function %s from public, anon', f);
    if has_function_privilege('anon', f, 'execute') then
      raise exception 'anon can still execute %', f;
    end if;
    if not has_function_privilege('service_role', f, 'execute') then
      raise exception 'service_role lost execute on %, which would break the engine', f;
    end if;
  end loop;
end;
$vault$;

commit;
