-- Our own timeouts stop being the model's verdict.
--
-- The router's race deadline and the health probe's own cap are numbers we chose. Until now both
-- were recorded as model_timeout, counted as the model failing, and could disable it: five counted
-- failures set ai_models.enabled = false, and three consecutive probe failures set
-- ai_model_health.auto_restricted = true. deepseek-v4-flash:free sits restricted today for exactly
-- that reason, its last error being the abort our own 20-second cap produced.
--
-- Now the code names whose failure it was, and the counters read the code.
--
-- Rollback:
--   re-run the record_ai_model_attempt definition from
--   20261215280000_attempt_cost_in_currency.sql and the suly_record_model_probe definition from
--   20261213131000_model_probe_rpc.sql, then
--   update ai_model_health set auto_restricted = false, restriction_reason = null, restricted_at = null
--    where model_id in (select id from ai_models where name like 'deepseek%');

create or replace function public.record_ai_model_attempt(
  p_model_id integer,
  p_provider_id integer,
  p_model_name text,
  p_user_id uuid,
  p_status text,
  p_duration_ms integer,
  p_error_code text default null,
  p_error_reason text default null,
  p_route text default null,
  p_prompt_tokens integer default null,
  p_completion_tokens integer default null,
  p_request_text text default null,
  p_response_text text default null,
  p_turn_id uuid default null,
  p_user_message_id uuid default null,
  p_assistant_message_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'auth'
as $function$
declare
  v_threshold integer;
  v_window_minutes integer;
  v_auto_restrict_enabled boolean;
  v_model_name text;
  v_health public.ai_model_health%rowtype;
  v_is_failure boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_status not in ('success', 'error', 'timeout', 'empty', 'cancelled') then
    raise exception 'Invalid attempt status' using errcode = '22023';
  end if;
  if p_duration_ms is null or p_duration_ms < 0 then
    raise exception 'duration_ms must be non-negative' using errcode = '22023';
  end if;

  select m.name, m.restriction_failure_threshold, m.restriction_window_minutes
    into v_model_name, v_threshold, v_window_minutes
  from public.ai_models m
  where m.id = p_model_id;
  if not found then
    raise exception 'Model not found' using errcode = 'P0002';
  end if;
  select s.health_auto_restrict_enabled into v_auto_restrict_enabled
  from public.ai_router_settings s where s.id = 1;
  v_auto_restrict_enabled := coalesce(v_auto_restrict_enabled, true);
  -- A failure we caused is not a failure of the model. The router names its own race deadline
  -- router_deadline and the probe names its own cap probe_timeout; neither may reach the health
  -- score or the auto-restriction, which is how a 20-second cap once marked a model that was only
  -- slow. The attempt row keeps the code, so the fact is recorded without becoming a verdict.
  v_is_failure := p_status in ('error', 'timeout', 'empty')
    and left(coalesce(btrim(p_error_code), ''), 40) not in ('router_deadline', 'client_cancelled', 'race_lost', 'probe_timeout');

  insert into public.ai_model_attempt_logs
    (model_id, model_name, provider_id, user_id, attempt_status, duration_ms, error_code, error_reason,
     route, prompt_tokens, completion_tokens, request_text, response_text, turn_id, user_message_id, assistant_message_id)
  values
    (p_model_id, coalesce(nullif(left(btrim(p_model_name), 200), ''), v_model_name), p_provider_id,
     p_user_id, p_status, p_duration_ms, left(nullif(btrim(p_error_code), ''), 100),
     left(nullif(btrim(p_error_reason), ''), 1000),
     left(nullif(btrim(p_route), ''), 60), p_prompt_tokens, p_completion_tokens,
     p_request_text, p_response_text, p_turn_id, p_user_message_id, p_assistant_message_id);

  insert into public.ai_model_health as h
    (model_id, total_attempts, successful_attempts, failed_attempts, consecutive_failures,
     last_attempt_at, updated_at)
  values
    (p_model_id, 1, case when v_is_failure then 0 else 1 end, case when v_is_failure then 1 else 0 end,
     case when v_is_failure then 1 else 0 end, now(), now())
  on conflict (model_id) do update set
    total_attempts = h.total_attempts + 1,
    successful_attempts = h.successful_attempts + case when v_is_failure then 0 else 1 end,
    failed_attempts = h.failed_attempts + case when v_is_failure then 1 else 0 end,
    consecutive_failures = case when v_is_failure then h.consecutive_failures + 1 else 0 end,
    last_attempt_at = now(),
    updated_at = now();

  if v_is_failure and v_auto_restrict_enabled then
    select * into v_health from public.ai_model_health where model_id = p_model_id;
    if v_health.consecutive_failures >= coalesce(v_threshold, 5) then
      update public.ai_models set enabled = false where id = p_model_id;
    end if;
  end if;

  return jsonb_build_object('ok', true);
end;
$function$;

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

    if p_status = 'error' and left(coalesce(btrim(p_error_code), ''), 40) = 'probe_timeout' then
      -- Our probe's own cap cut a model that was still working. Record the run and the reason, but
      -- do not count it as the model failing: three of these used to restrict a model outright.
      update public.ai_model_probe_state
      set last_scheduled_at = now(),
          last_error_code = 'probe_timeout',
          updated_at = now()
      where model_id = p_model_id;
    elsif p_status = 'error' then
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
