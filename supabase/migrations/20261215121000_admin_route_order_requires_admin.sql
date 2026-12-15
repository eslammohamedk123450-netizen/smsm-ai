-- suly_admin_route_order now checks the thing its name promises.
--
-- The function was created in 20261210090300 with a comment calling it "the admin door" and a grant
-- to authenticated, but its body was a plain SELECT over suly_model_order and ai_models with no admin
-- check. Any signed-in user could read the model routing order: which model serves which job, in what
-- order. That is configuration rather than user data, so the exposure is small - but a function that
-- announces a check and does not perform one is a trap for whoever relies on the name next, and the
-- three provider objects next to it (key status, key switch history, provider catalog) do check
-- public.suly_is_admin(). This makes the fourth one consistent with them.
--
-- What still works after this:
--   - an admin session: public.suly_is_admin() is true, the rows come back unchanged;
--   - a service_role call: allowed explicitly, because auth.role() is 'service_role' and that caller
--     has no user id for suly_is_admin() to match;
--   - nothing in the repository calls this function today (checked: only the migration that created
--     it mentions it), so no lane depends on the unchecked version.
--
-- The body is otherwise identical to the original: same rows, same order, same STABLE and
-- SECURITY DEFINER, same search_path.
--
-- Precondition: public.suly_is_admin() must exist. It is used by the policies on this database but is
-- not defined in this repository's migrations; this migration refuses to run rather than silently
-- granting access to everyone if it is missing.
--
-- Rollback: supabase/rollbacks/20261215121000_admin_route_order_requires_admin_rollback.sql

begin;

do $precondition$
begin
  if to_regprocedure('public.suly_is_admin()') is null then
    raise exception 'public.suly_is_admin() is missing; refusing to change the admin route order without an admin check to call';
  end if;
end;
$precondition$;

create or replace function public.suly_admin_route_order()
returns table (job text, order_position integer, model_id integer, model_identifier text)
language plpgsql
stable security definer
set search_path to 'pg_catalog', 'public'
as $$
begin
  if coalesce((select auth.role()), '') <> 'service_role' and not public.suly_is_admin() then
    raise exception 'admin_required' using errcode = '42501';
  end if;

  return query
    select o.job, o.order_position, m.id, o.model_identifier
      from public.suly_model_order o
      left join public.ai_models m on m.model_identifier = o.model_identifier
     where o.enabled
       and o.active_from <= now()
       and (o.active_until is null or now() < o.active_until)
     order by o.job, o.order_position;
end;
$$;

revoke all on function public.suly_admin_route_order() from public;
grant execute on function public.suly_admin_route_order() to authenticated, service_role;

commit;
