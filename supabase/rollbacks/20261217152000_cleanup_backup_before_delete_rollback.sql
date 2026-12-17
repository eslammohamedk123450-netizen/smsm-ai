-- Rollback for 20261217152000_cleanup_backup_before_delete.sql
--
-- Puts back the cleanup that deletes without keeping a copy, exactly as it stood before, and drops
-- the backup table. Rolling this back means the next apply run deletes with no copy - which is why
-- it exists only to undo the migration, not to undo a delete.

drop table if exists public.suly_cleanup_backups;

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
