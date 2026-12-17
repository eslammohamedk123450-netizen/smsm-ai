-- The daily cleanup: test data stops coming back as memory.
--
-- Nothing here decides anything the owner has not already had deleted by hand. On 15 Dec he
-- approved deleting the harness conversations and their messages in five batches, and the same
-- rows have been piling up since: today the database holds 524 conversations belonging to
-- @suly-test.invalid accounts, 954 of their messages and 131 of their memories. A one-off batch
-- does not hold; a job does.
--
-- Two things are deliberately not automatic:
--   * The job runs in 'report' mode until someone sets mode = 'apply'. Report mode counts exactly
--     what apply would delete and writes the counts down, and deletes nothing.
--   * The test accounts themselves (auth.users) are counted, never deleted: removing an account is
--     the owner's word, not a schedule's.
--
-- What apply mode deletes, and only this:
--   1. Conversations of a @suly-test.invalid account, or flagged is_test, older than min_age_hours.
--      The age guard keeps a test that is running right now out of it.
--   2. Their rows in the five tables that would otherwise be left behind with conversation_id set
--      to null (suly_ai_requests, suly_credit_holds, suly_friction_events, telegram_chats,
--      user_tasks). Deleting the conversation alone turns them into exactly the orphan rows this
--      job exists to prevent. Nothing references those five tables, so removing them is safe.
--   3. Memories of those test accounts, older than min_age_hours.
--   4. Log rows older than log_retention_days. Today that deletes nothing: the oldest log row in
--      the database is younger than 30 days. It is a cap, not a cleanup.
--
-- Deleting a conversation cascades to suly_messages, suly_message_model_log, agent_task_memory,
-- agent_workspaces, global_media_assets, suly_task_ratings and task_ledger.
--
-- Every run writes one row in suly_cleanup_runs, whatever it did. A run that deletes nothing is
-- still a run that says so.

create table if not exists public.suly_cleanup_settings (
  id boolean primary key default true check (id),
  mode text not null default 'report' check (mode in ('report', 'apply')),
  min_age_hours integer not null default 24 check (min_age_hours between 1 and 720),
  log_retention_days integer not null default 30 check (log_retention_days between 7 and 3650),
  updated_at timestamptz not null default now()
);

insert into public.suly_cleanup_settings (id) values (true) on conflict (id) do nothing;

-- One run never takes more than a batch. A cleanup that removes everything it can find in one
-- statement is the shape of an accident; this one stops at batch_size and says how many are left,
-- so the next run takes the next batch.
alter table public.suly_cleanup_settings
  add column if not exists batch_size integer not null default 200
  check (batch_size between 1 and 5000);

create table if not exists public.suly_cleanup_runs (
  id bigserial primary key,
  ran_at timestamptz not null default now(),
  mode text not null,
  test_accounts integer not null default 0,
  test_conversations integer not null default 0,
  test_messages integer not null default 0,
  test_memories integer not null default 0,
  dependent_rows integer not null default 0,
  log_rows integer not null default 0,
  deleted jsonb not null default '{}'::jsonb,
  detail jsonb not null default '{}'::jsonb
);

alter table public.suly_cleanup_settings enable row level security;
alter table public.suly_cleanup_runs enable row level security;

revoke all on public.suly_cleanup_settings from anon, authenticated;
revoke all on public.suly_cleanup_runs from anon, authenticated;

create or replace function public.suly_cleanup_daily(p_mode text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_mode text;
  v_batch integer;
  v_remaining integer := 0;
  v_age integer;
  v_days integer;
  v_cut timestamptz;
  v_logcut timestamptz;
  v_convs uuid[];
  v_accounts integer := 0;
  v_conversations integer := 0;
  v_messages integer := 0;
  v_memories integer := 0;
  v_dependents integer := 0;
  v_logs integer := 0;
  v_deleted jsonb := '{}'::jsonb;
  v_n integer;
  v_run_id bigint;
  v_test_mail constant text := '%@suly-test.invalid';
begin
  -- Only the database owner (the cron job's role) may run this. A signed-in user reaching the RPC
  -- over the API is refused, and so is the service role: deleting is not something a request does.
  if session_user not in ('postgres', 'supabase_admin') then
    raise exception 'owner role required' using errcode = '42501';
  end if;

  select coalesce(p_mode, s.mode), s.min_age_hours, s.log_retention_days, s.batch_size
    into v_mode, v_age, v_days, v_batch
  from public.suly_cleanup_settings s where s.id;

  if v_mode not in ('report', 'apply') then
    raise exception 'unknown cleanup mode %', v_mode using errcode = '22023';
  end if;

  v_cut := now() - make_interval(hours => v_age);
  v_logcut := now() - make_interval(days => v_days);

  -- The accounts are counted, never removed: that is his word to give.
  select count(*) into v_accounts from auth.users u where u.email like v_test_mail;

  select coalesce(array_agg(b.id), '{}'::uuid[]) into v_convs
  from (
    select c.id
    from public.suly_conversations c
    join auth.users u on u.id = c.user_id
    where (c.is_test is true or u.email like v_test_mail)
      and c.created_at < v_cut
    order by c.created_at
    limit v_batch
  ) b;

  v_conversations := coalesce(array_length(v_convs, 1), 0);

  -- How many more are waiting: the number the next run will take.
  select count(*) - v_conversations into v_remaining
  from public.suly_conversations c
  join auth.users u on u.id = c.user_id
  where (c.is_test is true or u.email like v_test_mail)
    and c.created_at < v_cut;

  select count(*) into v_messages from public.suly_messages m where m.conversation_id = any(v_convs);

  select count(*) into v_memories
  from public.agent_memories m
  join auth.users u on u.id = m.user_id
  where u.email like v_test_mail and m.created_at < v_cut;

  select
    (select count(*) from public.suly_ai_requests where conversation_id = any(v_convs))
    + (select count(*) from public.suly_credit_holds where conversation_id = any(v_convs))
    + (select count(*) from public.suly_friction_events where conversation_id = any(v_convs))
    + (select count(*) from public.telegram_chats where conversation_id = any(v_convs))
    + (select count(*) from public.user_tasks where conversation_id = any(v_convs))
    into v_dependents;

  select
    (select count(*) from public.ai_provider_key_events where created_at < v_logcut)
    + (select count(*) from public.ai_model_attempt_logs where created_at < v_logcut)
    + (select count(*) from public.service_key_health_events where created_at < v_logcut)
    + (select count(*) from public.tool_execution_logs where created_at < v_logcut)
    + (select count(*) from public.suly_ai_request_events where created_at < v_logcut)
    + (select count(*) from public.ai_cache_events where created_at < v_logcut)
    + (select count(*) from public.suly_turn_failures where created_at < v_logcut)
    into v_logs;

  if v_mode = 'apply' and v_conversations > 0 then
    -- The five set-null children first, so deleting the conversation does not orphan them.
    delete from public.suly_ai_requests where conversation_id = any(v_convs);
    get diagnostics v_n = row_count; v_deleted := v_deleted || jsonb_build_object('suly_ai_requests', v_n);
    delete from public.suly_credit_holds where conversation_id = any(v_convs);
    get diagnostics v_n = row_count; v_deleted := v_deleted || jsonb_build_object('suly_credit_holds', v_n);
    delete from public.suly_friction_events where conversation_id = any(v_convs);
    get diagnostics v_n = row_count; v_deleted := v_deleted || jsonb_build_object('suly_friction_events', v_n);
    delete from public.telegram_chats where conversation_id = any(v_convs);
    get diagnostics v_n = row_count; v_deleted := v_deleted || jsonb_build_object('telegram_chats', v_n);
    delete from public.user_tasks where conversation_id = any(v_convs);
    get diagnostics v_n = row_count; v_deleted := v_deleted || jsonb_build_object('user_tasks', v_n);
    delete from public.suly_conversations where id = any(v_convs);
    get diagnostics v_n = row_count; v_deleted := v_deleted || jsonb_build_object('suly_conversations', v_n);
  end if;

  if v_mode = 'apply' and v_memories > 0 then
    delete from public.agent_memories m
    using auth.users u
    where u.id = m.user_id and u.email like v_test_mail and m.created_at < v_cut;
    get diagnostics v_n = row_count; v_deleted := v_deleted || jsonb_build_object('agent_memories', v_n);
  end if;

  if v_mode = 'apply' and v_logs > 0 then
    delete from public.ai_provider_key_events where created_at < v_logcut;
    delete from public.ai_model_attempt_logs where created_at < v_logcut;
    delete from public.service_key_health_events where created_at < v_logcut;
    delete from public.tool_execution_logs where created_at < v_logcut;
    delete from public.suly_ai_request_events where created_at < v_logcut;
    delete from public.ai_cache_events where created_at < v_logcut;
    delete from public.suly_turn_failures where created_at < v_logcut;
  end if;

  insert into public.suly_cleanup_runs
    (mode, test_accounts, test_conversations, test_messages, test_memories, dependent_rows, log_rows, deleted, detail)
  values
    (v_mode, v_accounts, v_conversations, v_messages, v_memories, v_dependents, v_logs, v_deleted,
     jsonb_build_object(
       'min_age_hours', v_age,
       'log_retention_days', v_days,
       'batch_size', v_batch,
       'waiting_after_this_run', v_remaining,
       'cutoff', v_cut,
       'log_cutoff', v_logcut,
       'deleted_rows_total', coalesce((select sum(value::text::bigint) from jsonb_each_text(v_deleted)), 0)
     ))
  returning id into v_run_id;

  return jsonb_build_object(
    'run_id', v_run_id,
    'mode', v_mode,
    'test_accounts_kept', v_accounts,
    'test_conversations', v_conversations,
    'test_messages', v_messages,
    'test_memories', v_memories,
    'dependent_rows', v_dependents,
    'log_rows', v_logs,
    'waiting_after_this_run', v_remaining,
    'deleted', v_deleted
  );
end;
$function$;

revoke all on function public.suly_cleanup_daily(text) from anon, authenticated;

-- One job, replaced in place, so running this migration twice leaves one job and not two.
do $do$
begin
  if exists (select 1 from cron.job where jobname = 'suly-cleanup-daily') then
    perform cron.unschedule('suly-cleanup-daily');
  end if;
  perform cron.schedule('suly-cleanup-daily', '23 3 * * *', 'select public.suly_cleanup_daily();');
end;
$do$;
