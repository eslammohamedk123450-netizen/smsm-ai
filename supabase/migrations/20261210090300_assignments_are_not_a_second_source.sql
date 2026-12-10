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
--   * nothing else: the two remaining readers are named below, and the guard that stops
--     new rows waits until they are moved.
--
-- The rows themselves stay. They are the rollback: if the order table has to be dropped,
-- the old assignments are still there and the router of the previous release reads them.
--
-- Rollback is in the footer.

begin;

comment on table public.ai_route_model_assignments is
  'DEPRECATED 2026-12-10. The router no longer reads this table: candidate order comes from public.suly_model_order through suly_service_model_order(job). Rows are kept only so a rollback to the previous release still has its assignments. Do not add rows here.';

-- No trigger yet, deliberately. Two readers of the old table are still in the tree:
-- the placement run (supabase/functions/provider-key-placement) writes assignments when
-- it places a model, and the admin catalog screen in apps/mobile reads them to draw the
-- chat order. A guard here would break the placement run at three in the morning and
-- leave the screen blank. The trigger goes in with the change that moves those two onto
-- the order, not before it.

commit;

-- ---------------------------------------------------------------------------
-- Rollback. Exact, and in this order.
-- ---------------------------------------------------------------------------
-- begin;
--   drop trigger if exists suly_route_assignments_deprecated on public.ai_route_model_assignments;
--   drop function if exists public.suly_route_assignments_deprecated();
--   comment on table public.ai_route_model_assignments is null;
-- commit;
--
-- After the rollback the old table is writable again and carries no note saying it is
-- deprecated. No row was ever deleted by this file, in either direction.
