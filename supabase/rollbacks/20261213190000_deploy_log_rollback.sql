-- Rollback for 20261213190000_deploy_log.sql.
--
-- Drops the deploy log and its view. Nothing reads them at runtime; the only loss is the history of
-- what was deployed and when, which is the point of the table, so export it first if it has rows.

drop view if exists public.deploy_live;
drop table if exists public.deploy_log;

delete from supabase_migrations.schema_migrations where version = '20261213190000';
