-- The three provider views read a table no client may read, so every signed-in caller got an error.
--
-- All three are created `with (security_invoker = true)`, so they run with the caller's privileges, and
-- all three read `public.ai_providers` - a base table that holds provider credentials and vault
-- identifiers and therefore carries no grant for any client role (migration 011 revokes it explicitly).
-- The consequence, measured at baseline before any of today's migrations: an authenticated caller
-- selecting `suly_provider_key_status` gets
--
--   42501 permission denied for table ai_providers
--
-- not zero rows. The comment in 20261209233000 assumed the caller would see no rows; a missing grant
-- is an error, not an empty result. The mobile admin screen reads both key views directly
-- (apps/mobile/src/features/admin/admin-service.ts), so this is a live fault: the admin gets the error
-- too, because a privilege check fails before any policy is consulted.
--
-- The fix keeps the rule that no client role ever holds a privilege on `ai_providers`:
--
--   * the two admin views stop joining the table. They join `public.suly_provider_identity()`, a
--     SECURITY DEFINER function that returns (id, name, provider_type) only when the caller is an admin
--     (or a service_role call). A non-admin joins against zero rows, so the view returns zero rows -
--     which is what the three objects were designed to do - and never an error. The keys side is
--     unchanged and still filtered by its own policies, because the views stay security_invoker.
--
--   * `ai_providers_catalog` is the opposite case: it exists so that a signed-in user can see the
--     provider list, and it selects only non-secret columns. It goes through
--     `public.suly_provider_catalog()`, which returns exactly those twelve columns, in that order, and
--     only to an authenticated or service_role call. The view stays security_invoker and is now a thin
--     select over the function.
--
--     It is deliberately NOT a definer view. A definer view would read the table with the owner's
--     rights and return whatever its column list says today - and the next person to add a column to
--     `ai_providers` and to that list would widen what a client can read without noticing. A function
--     with an explicit RETURNS TABLE is a contract that has to be edited on purpose.
--
-- Verified as a non-admin, the admin and service_role in a rolled-back transaction; see the report.
--
-- Rollback: supabase/rollbacks/20261215123000_provider_views_readable_rollback.sql

begin;

create or replace function public.suly_provider_identity()
returns table (id integer, name text, provider_type text)
language sql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $$
  select p.id, p.name, p.provider_type
  from public.ai_providers p
  where public.suly_is_admin()
     or coalesce((select auth.role()), '') = 'service_role'
     or current_setting('role', true) = 'service_role';
$$;

revoke all on function public.suly_provider_identity() from public, anon;
grant execute on function public.suly_provider_identity() to authenticated, service_role;

create or replace view public.suly_provider_key_status
with (security_invoker = true) as
select
  k.provider_id,
  p.name as provider_name,
  p.provider_type,
  k.id as key_id,
  k.label,
  k.account_hint,
  k.status,
  k.priority,
  k.models,
  coalesce(
    array_agg(l.model_identifier order by l.model_identifier) filter (where l.model_identifier is not null),
    '{}'::text[]
  ) as live_for_models,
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
group by
  k.provider_id, p.name, p.provider_type, k.id, k.label, k.account_hint, k.status,
  k.priority, k.models, k.last_probe_at, k.last_probe_status, k.last_probe_latency_ms,
  k.last_probe_model_count, k.last_error_code, k.last_error_at, k.cooldown_until,
  k.consecutive_failures;

create or replace view public.suly_provider_key_switch_log
with (security_invoker = true) as
select
  e.id,
  e.created_at,
  p.name as provider_name,
  e.model_identifier,
  e.event,
  e.reason_code,
  e.detail,
  fk.label as from_label,
  tk.label as to_label
from public.ai_provider_key_events e
join public.suly_provider_identity() p on p.id = e.provider_id
left join public.ai_provider_keys fk on fk.id = e.from_key_id
left join public.ai_provider_keys tk on tk.id = e.to_key_id;

create or replace function public.suly_provider_catalog()
returns table (
  id integer,
  name text,
  provider_type text,
  base_url text,
  enabled boolean,
  priority integer,
  timeout_seconds integer,
  description text,
  last_test_status text,
  last_tested_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $$
  select p.id, p.name, p.provider_type, p.base_url, p.enabled, p.priority, p.timeout_seconds,
         p.description, p.last_test_status, p.last_tested_at, p.created_at, p.updated_at
  from public.ai_providers p
  where coalesce((select auth.role()), '') in ('authenticated', 'service_role')
     or current_setting('role', true) = 'service_role';
$$;

revoke all on function public.suly_provider_catalog() from public, anon;
grant execute on function public.suly_provider_catalog() to authenticated, service_role;

create or replace view public.ai_providers_catalog
with (security_invoker = true)
as
select
  id,
  name,
  provider_type,
  base_url,
  enabled,
  priority,
  timeout_seconds,
  description,
  last_test_status,
  last_tested_at,
  created_at,
  updated_at
from public.suly_provider_catalog();

commit;
