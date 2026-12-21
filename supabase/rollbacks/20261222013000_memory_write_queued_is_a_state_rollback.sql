-- Rollback for 20261222013000_memory_write_queued_is_a_state.sql: `queued` stops being a status.
--
-- STRUCTURALLY VERIFIED, NEVER EXECUTED. Checked on 22 Dec 2026: step 6 of the gate is green with
-- this file (dev went from 244 without a rollback to 243, its stated allowance), the step order and
-- the restored function body are held by `_shared/attempt_status_lists_test.ts`, and the migration it
-- reverses is on dev at bb188bb. It has NOT been run against a database - no restore point was spent
-- on it, deliberately, because rehearsing a rollback on the live database is the larger risk. If you
-- are reading this during a rollback, you are the first person to run it: read it end to end first,
-- and read the counts STEP 1 prints before you go past them.
--
-- Written as an order, because it is the file someone runs at the worst moment. Each step says what
-- it restores and why it comes where it does; none of them deletes a row or changes one.
--
-- STEP 0 - the code. SQL cannot do this one.
--   Two deployed functions touch a queued row: `telegram-webhook` writes one (`recordAttempt` with
--   status "queued") and `agent-task-worker` closes one (`_shared/memory_judgement_job.ts`). While
--   either is live, step 1's counts are a moving target and the worker can rewrite a row between the
--   count and the constraint. Revert both functions to the commit before lane/memory-telegram first.
--   With that code deployed nothing writes `queued` any more, and nothing closes it either.
--
-- STEP 1 - the rows, before the lists that would reject them.
--   A constraint cannot be added while a row holds a value it does not allow: the transaction
--   aborts, and a rollback that aborted halfway leaves the database in a state neither the old code
--   nor the new one understands. So this step refuses instead of rewriting. It counts what the
--   restored lists would reject and stops, naming the table and the statuses. Nothing is deleted and
--   no status is changed by this file.
--
--   A queued row is a promise that the memory write would happen later. Converting it to `error` says
--   the write did not happen, which is true, and it is a decision about someone's memory - so it is
--   made by a person, deliberately, with this statement, after reading the rows:
--
--     select attempt_status, count(*) from public.ai_model_attempt_logs
--      where attempt_status not in ('success','error','timeout','empty','cancelled','declined')
--      group by attempt_status;
--
--     update public.ai_model_attempt_logs
--        set attempt_status = 'error',
--            error_code = coalesce(error_code, 'memory_write_queued'),
--            error_reason = 'Rolled back while queued: the memory write never happened.'
--      where attempt_status = 'queued';
--
--     update public.suly_message_model_log
--        set attempt_status = 'error',
--            error_code = coalesce(error_code, 'memory_write_queued')
--      where attempt_status = 'queued';
--
--   `suly_message_model_log` has no `error_reason` column. A rollback that wrote one would fail on the
--   table it was trying to repair, which is why the two statements are not the same statement.
--
-- STEP 2 - the function, before the constraints.
--   `record_ai_model_attempt` is restored verbatim from
--   20261216203000_our_timeouts_are_not_the_models_failure.sql: its status list is the five values it
--   had, so the door rejects `queued` again. It comes before the constraints because the door is what
--   a call goes through: with the old list back, a stray queued call throws a named error that says
--   which status was refused, instead of a constraint violation that says nothing about the caller.
--
--   This also restores the disagreement the migration fixed: the columns accept `declined` and this
--   function refuses it. That is deliberate. A rollback puts back what was there; the repair belongs
--   in a forward migration, not in the way back.
--
-- STEP 3 - the constraints, to the lists they had.
--   `suly_message_model_log`: six values, from 20261216022000_message_model_log_attempt_status.sql,
--   which records the widening that was applied to the live database by hand on 16 Dec.
--   `ai_model_attempt_logs`: the same six. 007_model_health_monitoring.sql writes five, but the live
--   constraint carried `declined` too (measured 22 Dec, pg_get_constraintdef) - and a rollback that
--   narrows a list is the one direction that can reject rows already stored. Step 1 has already
--   refused if any row would be rejected either way, so this choice costs nothing and keeps the two
--   tables identical, which is the property the migration was about.
--
-- STEP 4 - the proof. The three lists are read back from the catalog and the file refuses if
--   `queued` survives in any of them. A rollback that silently did nothing is the same failure as a
--   migration that silently did nothing, and it is the harder one to notice: everything looks old.

begin;

-- STEP 1: refuse, never rewrite.
do $rows$
declare
  v_bad text;
begin
  select string_agg(attempt_status || ' (' || n || ' rows)', ', ' order by attempt_status)
    into v_bad
  from (
    select attempt_status, count(*) as n
    from public.ai_model_attempt_logs
    where attempt_status not in ('success', 'error', 'timeout', 'empty', 'cancelled', 'declined')
    group by attempt_status
  ) s;
  if v_bad is not null then
    raise exception 'rollback stopped, nothing changed: ai_model_attempt_logs holds % and the restored list would reject them. Convert them first - the statements are in STEP 1 of this file.', v_bad;
  end if;

  select string_agg(attempt_status || ' (' || n || ' rows)', ', ' order by attempt_status)
    into v_bad
  from (
    select attempt_status, count(*) as n
    from public.suly_message_model_log
    where attempt_status not in ('success', 'error', 'timeout', 'empty', 'cancelled', 'declined')
    group by attempt_status
  ) s;
  if v_bad is not null then
    raise exception 'rollback stopped, nothing changed: suly_message_model_log holds % and the restored list would reject them. Convert them first - the statements are in STEP 1 of this file.', v_bad;
  end if;
end
$rows$;

-- STEP 2: the door, verbatim from 20261216203000.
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

-- STEP 3: the two lists, back to what they allowed.
alter table public.ai_model_attempt_logs
  drop constraint if exists ai_model_attempt_logs_attempt_status_check;

alter table public.ai_model_attempt_logs
  add constraint ai_model_attempt_logs_attempt_status_check
  check (attempt_status in ('success', 'error', 'timeout', 'empty', 'cancelled', 'declined'));

alter table public.suly_message_model_log
  drop constraint if exists suly_message_model_log_attempt_status_check;

alter table public.suly_message_model_log
  add constraint suly_message_model_log_attempt_status_check
  check (attempt_status in ('success', 'error', 'timeout', 'empty', 'cancelled', 'declined'));

-- STEP 4: read it back. A rollback that did nothing must not look like one that worked.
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

  if v_attempts is null or position('queued' in v_attempts) > 0 then
    raise exception 'ai_model_attempt_logs still allows queued: %', coalesce(v_attempts, 'constraint missing');
  end if;
  if v_log is null or position('queued' in v_log) > 0 then
    raise exception 'suly_message_model_log still allows queued: %', coalesce(v_log, 'constraint missing');
  end if;
  if v_function is null or position('p_status not in (''success'', ''error'', ''timeout'', ''empty'', ''cancelled'')' in v_function) = 0 then
    raise exception 'record_ai_model_attempt does not carry its old status list: the door was not restored';
  end if;
end
$proof$;

commit;
