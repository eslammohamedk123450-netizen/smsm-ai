-- 20261210090300_assignments_are_not_a_second_source.sql
--
-- NOT APPLIED. Branch only, part of the batch. Running it changes the live tables.
--
-- ai_route_model_assignments said which model holds which lane. suly_model_order says
-- the same thing now, and the router reads only that. Two tables that both claim to say
-- what comes first will disagree eventually, and the disagreement shows up as a lane
-- serving a model nobody put there. So this file marks the old table for what it is
-- without deleting a single row:
--
--   * the comment says it is no longer read, and where the order lives now;
--   * a guard that refuses new rows, because nothing writes here any more;
--   * suly_admin_route_order, so the admin screen can draw a lane from the order instead.
--
-- The rows themselves stay. They are the rollback: if the order table has to be dropped,
-- the old assignments are still there and the router of the previous release reads them.
--
-- Rollback is in the footer.

begin;

comment on table public.ai_route_model_assignments is
  'DEPRECATED 2026-12-10. The router no longer reads this table: candidate order comes from public.suly_model_order through suly_service_model_order(job). Rows are kept only so a rollback to the previous release still has its assignments. Do not add rows here.';

-- The guard. Nothing in the tree writes this table any more: the placement run writes
-- suly_model_order now, and the only remaining reader is the admin catalog screen, which
-- reads. So a trigger here stops a second source from quietly filling up again, and the
-- message it raises says where to write instead.
--
-- The one known reader left is apps/mobile/src/features/admin/ModelRegistryCatalogScreen.tsx.
-- It draws the chat order from this table, so its display drifts from the real order
-- until it moves to suly_admin_route_order. Reads are unaffected by this trigger.
create or replace function public.suly_route_assignments_deprecated()
returns trigger
language plpgsql
as $$
begin
  raise exception 'ai_route_model_assignments is deprecated: the order now lives in suly_model_order. Write there instead.'
    using errcode = '42501';
end;
$$;

drop trigger if exists suly_route_assignments_deprecated on public.ai_route_model_assignments;
create trigger suly_route_assignments_deprecated
  before insert or update on public.ai_route_model_assignments
  for each row execute function public.suly_route_assignments_deprecated();

-- The admin door to the same order, for the screen above once it moves. It reads the
-- order table and nothing else, and it exists so the screen never needs the deprecated
-- table to draw a lane.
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

-- ---------------------------------------------------------------------------
-- Rollback. Exact, and in this order.
-- ---------------------------------------------------------------------------
-- begin;
--   drop function if exists public.suly_admin_route_order();
--   drop trigger if exists suly_route_assignments_deprecated on public.ai_route_model_assignments;
--   drop function if exists public.suly_route_assignments_deprecated();
--   comment on table public.ai_route_model_assignments is null;
-- commit;
--
-- After the rollback the old table is writable again and carries no note saying it is
-- deprecated. No row was ever deleted by this file, in either direction.
