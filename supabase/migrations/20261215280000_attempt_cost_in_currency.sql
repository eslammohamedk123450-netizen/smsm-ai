-- The cost of a turn, in the currency the provider actually bills in.
--
-- Luna answers every user turn and GateAI publishes its price in Egyptian pounds. Returning null for
-- a non-USD price left the one model that matters unpriced, which is the opposite of useful. The
-- amount is now returned in its own currency with the currency beside it, and nothing is converted:
-- a rate is another guess, and a rate with a date is the owner's call, not ours.
--
-- The columns and the trigger are here so every writer is covered: the RPC the chat path calls, the
-- direct insert the memory judgement makes, and anything added later. A row that knows its tokens
-- gets its cost; a row whose model has no published price stays null, which is an unknown bill and
-- not a free one.

alter table public.ai_model_attempt_logs
  add column if not exists cost_amount numeric(14, 6),
  add column if not exists cost_currency text;

comment on column public.ai_model_attempt_logs.cost_amount is
  'What this attempt cost, in cost_currency. Null when the model has no published price.';
comment on column public.ai_model_attempt_logs.cost_currency is
  'The currency cost_amount is in, as the provider bills it. Never converted.';

-- cost_usd was written by nothing and would have been a second truth beside cost_amount.
alter table public.ai_model_attempt_logs drop column if exists cost_usd;

create or replace function public.suly_attempt_cost(
  p_model_id integer,
  p_prompt_tokens integer,
  p_completion_tokens integer,
  p_peak boolean default true
)
returns table (amount numeric, currency text)
language sql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $function$
  select
    case
      when coalesce(p.input_per_million, p.input_peak_per_million) is null then null
      else round(
        (
          coalesce(p_prompt_tokens, 0) *
            (case when coalesce(p_peak, true) then coalesce(p.input_peak_per_million, p.input_per_million) else p.input_per_million end)
          + coalesce(p_completion_tokens, 0) *
            (case when coalesce(p_peak, true) then coalesce(p.output_peak_per_million, p.output_per_million) else p.output_per_million end)
        ) / 1000000.0,
        6
      )
    end as amount,
    p.currency
  from public.suly_model_prices p
  where p.model_id = p_model_id;
$function$;

revoke all on function public.suly_attempt_cost(integer, integer, integer, boolean) from public;
grant execute on function public.suly_attempt_cost(integer, integer, integer, boolean) to service_role;

create or replace function public.suly_fill_attempt_cost()
returns trigger
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_amount numeric;
  v_currency text;
begin
  if new.model_id is null or (new.prompt_tokens is null and new.completion_tokens is null) then
    return new;
  end if;
  select c.amount, c.currency into v_amount, v_currency
  from public.suly_attempt_cost(new.model_id, new.prompt_tokens, new.completion_tokens, true) c;
  new.cost_amount := v_amount;
  new.cost_currency := v_currency;
  return new;
end;
$function$;

drop trigger if exists suly_attempt_cost_fill on public.ai_model_attempt_logs;
create trigger suly_attempt_cost_fill
  before insert or update of prompt_tokens, completion_tokens, model_id on public.ai_model_attempt_logs
  for each row execute function public.suly_fill_attempt_cost();

-- The chat path's writer could not record tokens at all, so its rows could never be priced.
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
  v_is_failure := p_status in ('error', 'timeout', 'empty');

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

-- Rollback: recreate record_ai_model_attempt without the new optional parameters, drop trigger
--   suly_attempt_cost_fill, drop function suly_fill_attempt_cost(), drop function suly_attempt_cost(integer, integer, integer, boolean),
--   then alter table ai_model_attempt_logs drop column cost_amount, drop column cost_currency.
