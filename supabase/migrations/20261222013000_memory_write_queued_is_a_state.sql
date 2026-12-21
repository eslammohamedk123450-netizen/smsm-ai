-- A deferred memory write is its own state, not a success.
--
-- Measured 22 Dec on v683: the Telegram door stamped every turn, wrote no `fact:` row, and nothing in
-- the record said a write was missing. The fix records a deferred write as `memory_write_queued`, but
-- the first version wrote it with `attempt_status = 'success'` - a counter that lies, because any
-- count of successes would count a write that had not happened yet.
--
-- Widening the column alone would not have been enough, and this is the trap worth writing down: the
-- row does not go through an insert from the function, it goes through `record_ai_model_attempt`,
-- which raises «Invalid attempt status» for anything outside its own list and is called under
-- `.catch(() => {})`. The row would have failed silently and the turn would have looked recorded.
--
-- So three things move together, and the last one is a correction of a disagreement that was already
-- here: the two tables' check constraints allowed `declined` while the function rejected it, so a
-- decline row was a call that always threw. The lists are identical now, in both tables and in the
-- function, and `queued` is in all three.
--
-- Rollback:
--   delete the queued rows this wrote, then re-run the record_ai_model_attempt definition from
--   20261216203000_our_timeouts_are_not_the_models_failure.sql, and restore the two constraints from
--   007_model_health_monitoring.sql and 20261216022000_message_model_log_attempt_status.sql.

begin;

-- The table the attempt row lands in.
alter table public.ai_model_attempt_logs
  drop constraint if exists ai_model_attempt_logs_attempt_status_check;

alter table public.ai_model_attempt_logs
  add constraint ai_model_attempt_logs_attempt_status_check
  check (attempt_status in ('success', 'error', 'timeout', 'empty', 'cancelled', 'declined', 'queued'));

-- The other record of the same attempt, kept in step so the two never disagree again.
alter table public.suly_message_model_log
  drop constraint if exists suly_message_model_log_attempt_status_check;

alter table public.suly_message_model_log
  add constraint suly_message_model_log_attempt_status_check
  check (attempt_status in ('success', 'error', 'timeout', 'empty', 'cancelled', 'declined', 'queued'));

-- And the door the row actually goes through.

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
  if p_status not in ('success', 'error', 'timeout', 'empty', 'cancelled', 'declined', 'queued') then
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


-- The proof travels with the migration.
--
-- A test can read this file and show the three lists agree as text. It cannot show the database
-- accepted them, and a migration that silently did nothing leaves every queued row rejected by the
-- door while the column looks widened. So the migration checks its own result: the two constraints
-- and the function's body are read back from the catalog, and any one of them missing `queued`
-- rolls the whole thing back with a sentence that names which.
do $proof$
declare
  v_attempts text;
  v_log text;
  v_function text;
begin
  select pg_get_constraintdef(c.oid) into v_attempts
  from pg_constraint c
  where c.conname = 'ai_model_attempt_logs_attempt_status_check';

  select pg_get_constraintdef(c.oid) into v_log
  from pg_constraint c
  where c.conname = 'suly_message_model_log_attempt_status_check';

  select p.prosrc into v_function
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where p.proname = 'record_ai_model_attempt' and n.nspname = 'public'
  limit 1;

  if v_attempts is null or position('queued' in v_attempts) = 0 then
    raise exception 'ai_model_attempt_logs still rejects queued: %', coalesce(v_attempts, 'constraint missing');
  end if;
  if v_log is null or position('queued' in v_log) = 0 then
    raise exception 'suly_message_model_log still rejects queued: %', coalesce(v_log, 'constraint missing');
  end if;
  -- The function's own list, not the word anywhere in its body: a comment that mentions `queued`
  -- would have satisfied a `position(...) > 0` check while the list still refused it.
  if v_function is null or position('p_status not in (''success'', ''error'', ''timeout'', ''empty'', ''cancelled'', ''declined'', ''queued'')' in v_function) = 0 then
    raise exception 'record_ai_model_attempt still rejects queued: its status list does not carry it';
  end if;
end
$proof$;

commit;
