-- Rollback for 20261213200000_friction_request_id.sql.
--
-- Drops the column and its index. Nothing reads the column at runtime: the app writes it when it
-- knows the turn, and the admin screens treat it as optional. Losing it only means a client-side
-- failure can no longer be read beside the server rows for the same turn.
--
-- No `begin;` and no `commit;`: the runner owns the transaction.

drop index if exists public.suly_friction_events_request_idx;
alter table public.suly_friction_events drop column if exists request_id;

delete from supabase_migrations.schema_migrations where version = '20261213200000';
