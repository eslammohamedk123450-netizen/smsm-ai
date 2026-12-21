-- Rollback for 20261221140000_deploy_log_says_who_measured_it.sql: the column and its constraint go.
-- Nothing reads them yet, so dropping them loses no data the row itself does not still carry.
alter table public.deploy_log drop constraint if exists deploy_log_provenance_check;
alter table public.deploy_log drop column if exists provenance;
