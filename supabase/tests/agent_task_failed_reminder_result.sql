-- Manual proof for 20261210030000_agent_task_failed_reminder_keeps_result.sql
-- Run only in a disposable/staging project, after that migration is applied there.
-- The transaction is rolled back; no queue or user data is retained.
--
-- Three checks, and the second one is the one that matters most: the change must not widen any
-- other job type. A failed brain task still drops its partial answer.

begin;
select set_config('request.jwt.claim.role', 'service_role', true);

do $$
declare
  v_user uuid;
  v_job uuid;
  v_claimed uuid;
  v_result jsonb;
  v_finished boolean;
begin
  select id into v_user from auth.users order by created_at limit 1;
  if v_user is null then
    raise exception 'An existing auth user is required for this proof';
  end if;

  -- 1. A failed reminder keeps the sentence the person reads back.
  insert into public.agent_task_jobs(user_id, job_type, payload, idempotency_key)
  values (v_user, 'reminder', '{"text":"أدفع الفاتورة"}'::jsonb, 'proof-reminder-' || gen_random_uuid()::text)
  returning id into v_job;
  select id into v_claimed from public.claim_agent_task_jobs('proof-worker-a', 1, 30, v_user);
  if v_claimed is distinct from v_job then
    raise exception 'The proof claimed an unexpected job';
  end if;
  v_finished := public.finish_agent_task_job(
    v_job, 'proof-worker-a', 'failed',
    '{"response":"التذكير ما اتبعتش. السبب من عندنا: النص اللي طلبته كان فاضي."}'::jsonb,
    'reminder_empty', 'internal reason'
  );
  if v_finished is not true then
    raise exception 'An owned, leased reminder could not be finished';
  end if;
  select result into v_result from public.agent_task_jobs where id = v_job;
  if v_result is null or v_result->>'response' is null then
    raise exception 'A failed reminder lost its sentence: %', coalesce(v_result::text, 'NULL');
  end if;

  -- 2. A failed brain task still drops its partial answer. The change is not a widening.
  insert into public.agent_task_jobs(user_id, job_type, payload, idempotency_key)
  values (v_user, 'brain_task', '{}'::jsonb, 'proof-brain-' || gen_random_uuid()::text)
  returning id into v_job;
  select id into v_claimed from public.claim_agent_task_jobs('proof-worker-b', 1, 30, v_user);
  if v_claimed is distinct from v_job then
    raise exception 'The proof claimed an unexpected job';
  end if;
  perform public.finish_agent_task_job(
    v_job, 'proof-worker-b', 'failed', '{"response":"half an answer"}'::jsonb, 'model_error', 'internal reason'
  );
  select result into v_result from public.agent_task_jobs where id = v_job;
  if v_result is not null then
    raise exception 'A failed brain task kept a partial answer: %', v_result::text;
  end if;

  -- 3. A worker that does not hold the lease still cannot finish anything.
  insert into public.agent_task_jobs(user_id, job_type, payload, idempotency_key)
  values (v_user, 'reminder', '{"text":"أدفع الفاتورة"}'::jsonb, 'proof-lease-' || gen_random_uuid()::text)
  returning id into v_job;
  select id into v_claimed from public.claim_agent_task_jobs('proof-worker-c', 1, 30, v_user);
  if public.finish_agent_task_job(v_job, 'proof-worker-d', 'failed', '{"response":"x"}'::jsonb, null, null) is not false then
    raise exception 'A worker without the lease finished a job';
  end if;

  raise notice 'agent_task_failed_reminder_result: all three checks passed';
end $$;

rollback;
