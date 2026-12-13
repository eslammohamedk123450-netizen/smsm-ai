-- The model health probe RPCs and the probe interval columns.
--
-- 027_model_health_probes.sql and 041_flexible_probes_and_fixed_agents.sql were never applied to
-- this database (no ledger rows), yet 027's two tables exist here with exactly the shape it
-- declares. model-health-check is live and its recordProbe throws "Could not persist health-check
-- result" on error, so today every probe run ends in that throw and nothing is written.
--
-- This file carries only what the live caller needs: the two interval columns, the probe-recording
-- RPC and the token its scheduled path reads. suly_trigger_model_health_check_daily from 027 is
-- deliberately not included: it schedules a cron job, which changes how often the function runs and
-- is not part of repairing the missing call.
begin;

alter table public.ai_router_settings
  add column if not exists probe_interval_minutes integer not null default 480,
  add column if not exists restricted_probe_interval_minutes integer not null default 120;

create or replace function public.suly_record_model_probe(
  p_model_id integer,
  p_provider_id integer,
  p_model_name text,
  p_provider_name text,
  p_run_type text,
  p_status text,
  p_duration_ms integer,
  p_error_code text,
  p_check_key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_rows integer;
  v_state public.ai_model_probe_state%rowtype;
  v_auto_restrict_enabled boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_model_id is null or p_provider_id is null
     or not exists (
       select 1 from public.ai_models m
       where m.id = p_model_id and m.provider_id = p_provider_id
     ) then
    raise exception 'Model/provider pair not found' using errcode = 'P0002';
  end if;
  if p_run_type not in ('manual', 'scheduled')
     or p_status not in ('success', 'error', 'skipped')
     or p_duration_ms is null or p_duration_ms < 0
     or p_check_key is null or char_length(p_check_key) not between 1 and 180 then
    raise exception 'Invalid model probe fields' using errcode = '22023';
  end if;

  insert into public.ai_model_probe_logs
    (check_key, model_id, provider_id, model_name, provider_name, run_type, status, duration_ms, error_code)
  values
    (p_check_key, p_model_id, p_provider_id,
     left(coalesce(nullif(btrim(p_model_name), ''), 'Unknown model'), 200),
     left(coalesce(nullif(btrim(p_provider_name), ''), 'Unknown provider'), 120),
     p_run_type, p_status, p_duration_ms, left(nullif(btrim(p_error_code), ''), 100))
  on conflict (check_key) do nothing;

  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    return jsonb_build_object('success', true, 'duplicate', true, 'check_key', p_check_key);
  end if;

  if p_run_type = 'scheduled' and p_status in ('success', 'error') then
    insert into public.ai_model_probe_state (model_id)
    values (p_model_id)
    on conflict (model_id) do nothing;

    select * into v_state
    from public.ai_model_probe_state
    where model_id = p_model_id
    for update;

    if p_status = 'error' then
      update public.ai_model_probe_state
      set consecutive_scheduled_failures = v_state.consecutive_scheduled_failures + 1,
          consecutive_scheduled_successes = 0,
          last_scheduled_status = 'error',
          last_scheduled_at = now(),
          last_error_code = left(nullif(btrim(p_error_code), ''), 100),
          updated_at = now()
      where model_id = p_model_id;

      select coalesce(s.health_auto_restrict_enabled, true)
        into v_auto_restrict_enabled
      from public.ai_router_settings s
      where s.id = 1;
      v_auto_restrict_enabled := coalesce(v_auto_restrict_enabled, true);

      if v_auto_restrict_enabled and v_state.consecutive_scheduled_failures + 1 >= 3 then
        insert into public.ai_model_health as existing_health
          (model_id, auto_restricted, restriction_reason, restricted_at, updated_at)
        values
          (p_model_id, true, 'Scheduled health probe failed three consecutive times.', now(), now())
        on conflict (model_id) do update set
          auto_restricted = true,
          restriction_reason = case
            when existing_health.auto_restricted then existing_health.restriction_reason
            else 'Scheduled health probe failed three consecutive times.'
          end,
          restricted_at = case
            when existing_health.auto_restricted then existing_health.restricted_at
            else now()
          end,
          updated_at = now();
      end if;
    else
      update public.ai_model_probe_state
      set consecutive_scheduled_failures = 0,
          consecutive_scheduled_successes = v_state.consecutive_scheduled_successes + 1,
          last_scheduled_status = 'success',
          last_scheduled_at = now(),
          last_error_code = null,
          updated_at = now()
      where model_id = p_model_id;

      if v_state.consecutive_scheduled_successes + 1 >= 2 then
        -- Clear only automatic health restriction. Never change the model's
        -- enabled flag or routing group: manual disables remain untouched.
        update public.ai_model_health
        set auto_restricted = false,
            restriction_reason = null,
            restricted_at = null,
            updated_at = now()
        where model_id = p_model_id and auto_restricted = true;
      end if;
    end if;

    select * into v_state
    from public.ai_model_probe_state
    where model_id = p_model_id;
  end if;

  return jsonb_build_object(
    'success', true,
    'duplicate', false,
    'check_key', p_check_key,
    'run_type', p_run_type,
    'status', p_status,
    'consecutive_scheduled_failures', coalesce(v_state.consecutive_scheduled_failures, 0),
    'consecutive_scheduled_successes', coalesce(v_state.consecutive_scheduled_successes, 0)
  );
end;
$$;

create or replace function public.suly_service_get_model_health_check_token()
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, auth, vault
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  return (
    select decrypted_secret
    from vault.decrypted_secrets
    where name = 'suly_model_health_check_token'
    limit 1
  );
end;
$$;

insert into supabase_migrations.schema_migrations (version, name)
values ('20261213131000', 'model_probe_rpc')
on conflict (version) do nothing;

commit;
