-- Undo 20261214020000_supabase_oauth.sql.
--
-- Order matters: the functions go before the tables they read, and the one-argument status overload
-- added by 20261214030000 goes with them if it is still there.
--
-- The vault secrets this migration can create are NOT dropped here: suly_supabase_app_store writes
-- the OAuth client secret, and suly_supabase_connection_save writes one access and one refresh
-- secret per person. Dropping a table cannot delete a vault secret, and doing it silently would be
-- worse than leaving it. List them before you drop anything:
--   select id, name from vault.secrets
--    where name like 'suly-supabase-%';
-- then delete the ones you mean to with vault.delete_secret(id).
-- As written on 2026-12-14 the app was never registered and no connection row existed, so there is
-- nothing in the vault to clean up.

drop function if exists public.suly_supabase_connection_status(uuid);
drop function if exists public.suly_supabase_connection_status();
drop function if exists public.suly_supabase_connection_mark_revoked(uuid);
drop function if exists public.suly_supabase_connection_read(uuid);
drop function if exists public.suly_supabase_connection_save(uuid, text, text, timestamptz, text, jsonb);
drop function if exists public.suly_supabase_state_claim(text);
drop function if exists public.suly_supabase_state_create(uuid, text);
drop function if exists public.suly_supabase_app_config();
drop function if exists public.suly_supabase_app_store(text, text, text, uuid);

drop table if exists public.supabase_connections;
drop table if exists public.supabase_oauth_states;
drop table if exists public.supabase_oauth_app;

delete from supabase_migrations.schema_migrations
 where version in ('20261214020000', '20261214030000');
