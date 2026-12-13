-- Rollback for 20261213180000_telegram_session_cache.sql.
--
-- Drops the session cache. The bot falls back to minting a session per message: slower and correct.
-- Rolling this back while the deployed function still reads the table makes every Telegram message
-- fail its session lookup, so roll the function back in the same step.
--
-- No `begin;` and no `commit;`: the runner owns the transaction.

drop index if exists public.telegram_user_sessions_expiry_idx;
drop table if exists public.telegram_user_sessions;

delete from supabase_migrations.schema_migrations where version = '20261213180000';
