-- Rollback for 20261213210000_migration_sources.sql.
--
-- Drops the mapping table. Nothing reads it at runtime; the loss is the record of which file produced
-- which ledger row, which is the whole point, so export it first if it has rows.

drop table if exists public.migration_sources;

delete from supabase_migrations.schema_migrations where version = '20261213210000';
