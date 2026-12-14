-- Rollback for 20261214070000_quiet_corner.sql.
--
-- Drops the corner's three tables and the security-definer functions that read and write them. The
-- tables hold only game state and played games, nothing the chat depends on, so dropping them
-- returns the app to the state before the corner existed. Functions first, so nothing is left
-- callable against a table that no longer exists.
drop function if exists public.suly_corner_games_for(uuid, integer);
drop function if exists public.suly_corner_film_set_self(text, jsonb, text);
drop function if exists public.suly_corner_film_self();
drop function if exists public.suly_corner_session_clear_self(text);
drop function if exists public.suly_corner_session_save_self(text, jsonb);
drop function if exists public.suly_corner_session_get_self(text);
drop function if exists public.suly_corner_record_self(text, jsonb, text, integer, text);
drop function if exists public.suly_corner_games_self(integer);
drop table if exists public.suly_corner_films;
drop table if exists public.suly_corner_sessions;
drop table if exists public.suly_corner_games;
