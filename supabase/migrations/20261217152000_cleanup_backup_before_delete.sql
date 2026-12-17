-- Before the cleanup deletes anything, it keeps a copy of every row it is about to remove.
--
-- The order the owner set on 15 Dec was: a full copy first, then delete in batches, with a count
-- before and after. The batch and the counts were there; the copy was not. A backup taken to a file
-- on someone's machine can be lost, and a backup taken after the delete is a wish. This one is a row
-- in the same database, written inside the same transaction as the delete: if the delete commits,
-- the copy is there, and if the transaction fails, neither happened.
--
-- What is kept: every row of every table the run touches - the conversations themselves, every
-- table that cascades from them, the memories of the test accounts, and any log rows old enough to
-- be capped. Each group is one row in `suly_cleanup_backups` holding the rows as jsonb plus the
-- count and the bytes, so the size of the copy is a number someone can read instead of a guess.
--
-- Report mode still copies nothing: there is nothing to copy when nothing is deleted.

create table if not exists public.suly_cleanup_backups (
  id bigserial primary key,
  run_id bigint,
  taken_at timestamptz not null default now(),
  kind text not null,
  row_count integer not null,
  bytes bigint not null,
  rows jsonb not null
);

create index if not exists suly_cleanup_backups_run_idx on public.suly_cleanup_backups (run_id);

alter table public.suly_cleanup_backups enable row level security;
revoke all on public.suly_cleanup_backups from anon, authenticated;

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
  v_backup jsonb := '{}'::jsonb;
  v_backup_bytes bigint := 0;
  v_backup_rows integer := 0;
  v_memories_losing_source integer := 0;
  v_by_flag integer := 0;
  v_by_domain_only integer := 0;
  v_n integer;
  v_run_id bigint;
  v_tbl text;
  v_kind text;
  v_test_mail constant text := '%@suly-test.invalid';
  -- Every table the delete reaches through the conversation. suly_conversations is handled on its
  -- own, because its key is `id`.
  v_children constant text[] := array[
    'suly_messages', 'suly_message_model_log', 'suly_ai_requests', 'suly_credit_holds',
    'suly_friction_events', 'telegram_chats', 'user_tasks', 'agent_task_memory',
    'agent_workspaces', 'global_media_assets', 'suly_task_ratings', 'task_ledger'
  ];
  v_logs_tables constant text[] := array[
    'ai_provider_key_events', 'ai_model_attempt_logs', 'service_key_health_events',
    'tool_execution_logs', 'suly_ai_request_events', 'ai_cache_events', 'suly_turn_failures'
  ];
begin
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

  select count(*) - v_conversations into v_remaining
  from public.suly_conversations c
  join auth.users u on u.id = c.user_id
  where (c.is_test is true or u.email like v_test_mail)
    and c.created_at < v_cut;

  -- Which condition found them, counted apart. The flag is a statement someone made about the
  -- conversation; the domain is an inference from the account's address. They agree today, and the
  -- point of counting them separately is that the day they stop agreeing is visible in the run
  -- instead of showing up as a deleted conversation someone cannot explain.
  select count(*) into v_by_flag
  from public.suly_conversations c
  join auth.users u on u.id = c.user_id
  where c.is_test is true and u.email not like v_test_mail and c.created_at < v_cut;

  select count(*) into v_by_domain_only
  from public.suly_conversations c
  join auth.users u on u.id = c.user_id
  where c.is_test is not true and u.email like v_test_mail and c.created_at < v_cut;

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

  -- The run is written before the work, so the copy and the delete can point at it.
  insert into public.suly_cleanup_runs
    (mode, test_accounts, test_conversations, test_messages, test_memories, dependent_rows, log_rows)
  values
    (v_mode, v_accounts, v_conversations, v_messages, v_memories, v_dependents, v_logs)
  returning id into v_run_id;

  if v_mode = 'apply' then
    -- 1. The copy. Everything below deletes only what was written down here first.
    insert into public.suly_cleanup_backups (run_id, kind, row_count, bytes, rows)
    select v_run_id, 'suly_conversations', count(*), coalesce(sum(pg_column_size(t)), 0),
           coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
    from public.suly_conversations t
    where t.id = any(v_convs);

    foreach v_tbl in array v_children loop
      execute format(
        'insert into public.suly_cleanup_backups (run_id, kind, row_count, bytes, rows)
         select $1, $2, count(*), coalesce(sum(pg_column_size(t)), 0), coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb)
         from public.%I t where t.conversation_id = any($3)', v_tbl)
      using v_run_id, v_tbl, v_convs;
    end loop;

    insert into public.suly_cleanup_backups (run_id, kind, row_count, bytes, rows)
    select v_run_id, 'agent_memories', count(*), coalesce(sum(pg_column_size(t)), 0),
           coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
    from public.agent_memories t
    join auth.users u on u.id = t.user_id
    where u.email like v_test_mail and t.created_at < v_cut;

    foreach v_tbl in array v_logs_tables loop
      execute format(
        'insert into public.suly_cleanup_backups (run_id, kind, row_count, bytes, rows)
         select $1, $2, count(*), coalesce(sum(pg_column_size(t)), 0), coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb)
         from public.%I t where t.created_at < $3', v_tbl)
      using v_run_id, v_tbl, v_logcut;
    end loop;

    -- Feedback on a message goes with the message through a cascade that does not pass through the
    -- conversation: it has no conversation_id of its own, so the loop above cannot see it, and a copy
    -- that missed it would lose the only record of what he said about an answer.
    insert into public.suly_cleanup_backups (run_id, kind, row_count, bytes, rows)
    select v_run_id, 'suly_message_feedback', count(*), coalesce(sum(pg_column_size(t)), 0),
           coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
    from public.suly_message_feedback t
    where t.message_id in (select m.id from public.suly_messages m where m.conversation_id = any(v_convs));

    -- Four more tables leave with the conversation and none of them carries a conversation_id:
    -- two hang off the workspace, two off the media asset. A copy keyed on the conversation cannot
    -- see them, which is how 1,691 steps and 102 reviews would have gone with no copy at all.
    insert into public.suly_cleanup_backups (run_id, kind, row_count, bytes, rows)
    select v_run_id, 'agent_workspace_steps', count(*), coalesce(sum(pg_column_size(t)), 0),
           coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
    from public.agent_workspace_steps t
    where t.workspace_id in (select w.id from public.agent_workspaces w where w.conversation_id = any(v_convs));

    insert into public.suly_cleanup_backups (run_id, kind, row_count, bytes, rows)
    select v_run_id, 'agent_workspace_reviews', count(*), coalesce(sum(pg_column_size(t)), 0),
           coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
    from public.agent_workspace_reviews t
    where t.workspace_id in (select w.id from public.agent_workspaces w where w.conversation_id = any(v_convs));

    insert into public.suly_cleanup_backups (run_id, kind, row_count, bytes, rows)
    select v_run_id, 'suly_media_asset_folders', count(*), coalesce(sum(pg_column_size(t)), 0),
           coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
    from public.suly_media_asset_folders t
    where t.asset_id in (select a.id from public.global_media_assets a where a.conversation_id = any(v_convs));

    insert into public.suly_cleanup_backups (run_id, kind, row_count, bytes, rows)
    select v_run_id, 'suly_media_favorites', count(*), coalesce(sum(pg_column_size(t)), 0),
           coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
    from public.suly_media_favorites t
    where t.asset_id in (select a.id from public.global_media_assets a where a.conversation_id = any(v_convs));

    -- A memory whose source message is deleted is not deleted with it: the link is set to null and
    -- the memory stays. It keeps its words and loses where they came from, and nobody can tell by
    -- looking. Counted every run, because a number that grows quietly is the whole problem.
    select count(*) into v_memories_losing_source
    from public.agent_memories m
    where m.source_message_id in (
      select msg.id from public.suly_messages msg where msg.conversation_id = any(v_convs)
    );

    select coalesce(sum(row_count), 0), coalesce(sum(bytes), 0) into v_backup_rows, v_backup_bytes
    from public.suly_cleanup_backups where run_id = v_run_id;

    -- 2. The delete. Same tables, same rows, and only after the copy above is written.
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

    delete from public.agent_memories m
    using auth.users u
    where u.id = m.user_id and u.email like v_test_mail and m.created_at < v_cut;
    get diagnostics v_n = row_count; v_deleted := v_deleted || jsonb_build_object('agent_memories', v_n);

    foreach v_tbl in array v_logs_tables loop
      execute format('delete from public.%I where created_at < $1', v_tbl) using v_logcut;
      get diagnostics v_n = row_count; v_deleted := v_deleted || jsonb_build_object(v_tbl, v_n);
    end loop;
  end if;

  update public.suly_cleanup_runs
     set deleted = v_deleted,
         detail = jsonb_build_object(
           'min_age_hours', v_age,
           'log_retention_days', v_days,
           'batch_size', v_batch,
           'waiting_after_this_run', v_remaining,
           'cutoff', v_cut,
           'log_cutoff', v_logcut,
           'backup_rows', v_backup_rows,
           'backup_bytes', v_backup_bytes,
           'memories_losing_source', v_memories_losing_source,
           'test_by_flag_only', v_by_flag,
           'test_by_domain_only', v_by_domain_only,
           'deleted_rows_total', coalesce((select sum(value::text::bigint) from jsonb_each_text(v_deleted)), 0)
         )
   where id = v_run_id;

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
    'backup_rows', v_backup_rows,
    'backup_bytes', v_backup_bytes,
    'memories_losing_source', v_memories_losing_source,
    'test_by_flag_only', v_by_flag,
    'test_by_domain_only', v_by_domain_only,
    'deleted', v_deleted
  );
end;
$function$;

revoke all on function public.suly_cleanup_daily(text) from anon, authenticated;
