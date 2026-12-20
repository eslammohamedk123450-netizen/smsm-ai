-- Rollback for 20261220094500_a_restriction_expires_on_its_own_clock.sql: remove the deadline, the
-- trigger that writes it, the log table and the trigger function, and put the release back on the
-- cooldown it read before.
--
-- WARNING: this rollback restores a defect, not just a state.
--
-- After it runs, the release reads coalesce(restricted_at, updated_at) again. updated_at is bumped by
-- every probe, so a restricted row with a null restricted_at restarts its own age on every probe and is
-- never old enough to be released - which is the 18 Dec failure: a recovery job that ran every 20
-- minutes for days, reported "succeeded" 753 times, and released nothing. Anyone running this file is
-- choosing that back, deliberately, because something worse is happening now. If that is not the
-- reason, do not run it.
--
-- Order matters and it is the reverse of the migration: the trigger goes before the column it writes,
-- the two functions go back to their 029 bodies before the log table they no longer insert into is
-- dropped, and the column goes last. Nothing here is destructive to data that existed before today: the
-- column and the table were both created by the migration being undone.
--
-- What is lost by running it, said plainly: the release goes back to reading coalesce(restricted_at,
-- updated_at), which is the defect - a row with a null restricted_at restarts its own age on every probe
-- and is never old enough to release. That is the state this migration was written to end, and a
-- rollback that pretends otherwise is worse than no rollback.

begin;

drop trigger if exists stamp_restriction_expiry on public.ai_model_health;
drop function if exists public.suly_stamp_restriction_expiry();

create or replace function public.suly_reset_stale_model_restrictions(p_cooldown_minutes integer default 30)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_count integer := 0;
  v_cooldown integer := greatest(5, least(coalesce(p_cooldown_minutes, 30), 1440));
begin
  update public.ai_model_health
     set auto_restricted = false,
         restriction_reason = null,
         restricted_at = null,
         consecutive_failures = 0,
         failure_window_started_at = null,
         updated_at = now()
   where auto_restricted = true
     and coalesce(restricted_at, updated_at) < now() - make_interval(mins => v_cooldown);

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function public.suly_trigger_model_recovery()
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, public, net, vault
as $$
declare
  v_token text;
  v_request_id bigint;
  v_released integer;
  v_cooldown integer := 30;
begin
  select coalesce(auto_recovery_cooldown_minutes, 30) into v_cooldown
  from public.ai_router_settings where id = 1;

  v_released := public.suly_reset_stale_model_restrictions(v_cooldown);

  select decrypted_secret into v_token
  from vault.decrypted_secrets
  where name = 'suly_model_health_check_token'
  limit 1;

  if v_token is null then
    return null;
  end if;

  select net.http_post(
    url := 'https://razvryvazmqvvqkzetuo.supabase.co/functions/v1/model-health-check',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-suly-health-check-secret', v_token
    ),
    body := jsonb_build_object('action', 'scheduled', 'released', v_released),
    timeout_milliseconds := 5000
  ) into v_request_id;

  return v_request_id;
end;
$$;

drop table if exists public.suly_model_restriction_log;
alter table public.ai_model_health drop column if exists expires_at;

commit;
