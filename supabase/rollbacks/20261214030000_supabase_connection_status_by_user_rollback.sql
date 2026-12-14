-- Undo 20261214030000_supabase_connection_status_by_user.sql.
-- Only the one-argument overload goes: the zero-argument status function predates this migration and
-- stays. Nothing else in the schema referred to the overload, so dropping it restores the prior state.
drop function if exists public.suly_supabase_connection_status(uuid);
