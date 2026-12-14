-- Rollback for 20261214220000_migration_sources_sha_key.sql.
drop index if exists public.migration_sources_version_sha_idx;
