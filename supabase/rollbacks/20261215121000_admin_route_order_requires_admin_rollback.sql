-- Rollback for 20261215121000_admin_route_order_requires_admin.
--
-- Restores the original function exactly as 20261210090300 created it: a SQL function with no admin
-- check, granted to authenticated and service_role. Running this reopens the read to any signed-in
-- user, which is the state the migration closed.

begin;

create or replace function public.suly_admin_route_order()
returns table (job text, order_position integer, model_id integer, model_identifier text)
language sql
stable security definer
set search_path to 'pg_catalog', 'public'
as $$
  select o.job, o.order_position, m.id, o.model_identifier
    from public.suly_model_order o
    left join public.ai_models m on m.model_identifier = o.model_identifier
   where o.enabled
     and o.active_from <= now()
     and (o.active_until is null or now() < o.active_until)
   order by o.job, o.order_position;
$$;

revoke all on function public.suly_admin_route_order() from public;
grant execute on function public.suly_admin_route_order() to authenticated, service_role;

commit;
