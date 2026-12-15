-- One place that says which statuses end a job.
--
-- Measured tonight: `finish_agent_task_job` accepted only completed, failed and cancelled, so a job
-- that ended partial or duplicate was refused and stayed `running` (job 19f20c71, delivered 20:14:14,
-- still running at 20:16:30). `finalize_agent_task_usage` restates the same narrower list, so a
-- partial or duplicate job's usage is never settled either - the work is done, the bill is not.
--
-- The column keeps the authority for which statuses are valid; this table keeps the authority for
-- which of them end a job, and the functions read it instead of restating a list of their own.

create table if not exists public.suly_status_sets (
  set_name text primary key,
  statuses text[] not null,
  note text
);

insert into public.suly_status_sets (set_name, statuses, note) values
  ('agent_job_terminal', array['completed', 'failed', 'cancelled', 'partial', 'duplicate'],
   'The statuses that end an agent_task_jobs row. Must be a subset of the table check constraint, and must include every non-running status it allows.')
on conflict (set_name) do update set statuses = excluded.statuses, note = excluded.note;

create or replace function public.suly_status_set(p_set text)
returns text[]
language sql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $function$
  select s.statuses from public.suly_status_sets s where s.set_name = p_set;
$function$;

revoke all on function public.suly_status_set(text) from public;
grant execute on function public.suly_status_set(text) to service_role;

-- The guard the platform calls to end a job: it reads the set.
create or replace function public.finish_agent_task_job(
  p_job_id uuid,
  p_worker_id text,
  p_status text,
  p_result jsonb default null,
  p_error_code text default null,
  p_error_message text default null
)
returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_updated integer;
begin
  if not (p_status = any (public.suly_status_set('agent_job_terminal'))) then
    raise exception 'invalid_terminal_status' using errcode = '22023';
  end if;

  update public.agent_task_jobs
     set status = p_status,
         result = coalesce(p_result, result),
         error_code = case when p_status in ('failed', 'cancelled') then left(p_error_code, 120) else null end,
         error_message = case when p_status in ('failed', 'cancelled') then left(p_error_message, 2000) else null end,
         locked_by = null,
         lease_until = null,
         completed_at = now(),
         updated_at = now()
   where id = p_job_id
     and status = 'running'
     and locked_by = p_worker_id
     and lease_until > now();

  get diagnostics v_updated = row_count;
  return v_updated = 1;
end;
$function$;


-- The settlement guard restates the same list, so a partial or duplicate job's usage was never
-- settled: the work is done and the bill is not. It reads the set now.
CREATE OR REPLACE FUNCTION public.finalize_agent_task_usage(p_job_id uuid, p_task_id uuid, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_job public.agent_task_jobs%rowtype;
  v_unknown_count integer;
  v_input_tokens bigint;
  v_output_tokens bigint;
  v_wallet jsonb;
  v_brain jsonb;
begin
  select * into v_job
    from public.agent_task_jobs
   where id = p_job_id and task_id = p_task_id and user_id = p_user_id
   for update;
  if not found then
    raise exception 'agent_job_not_found' using errcode = 'P0002';
  end if;
  if not (v_job.status = any (public.suly_status_set('agent_job_terminal'))) then
    return jsonb_build_object('finalized', false, 'status', 'billing_pending', 'reason', 'job_not_terminal');
  end if;

  select
    count(*) filter (where usage_status = 'unknown')::integer,
    coalesce(sum(input_tokens), 0),
    coalesce(sum(output_tokens), 0)
  into v_unknown_count, v_input_tokens, v_output_tokens
  from public.agent_step_usage
  where job_id = p_job_id and task_id = p_task_id and user_id = p_user_id;

  if v_unknown_count > 0 then
    return jsonb_build_object('finalized', false, 'status', 'billing_pending', 'reason', 'provider_usage_unavailable', 'unknown_usage_records', v_unknown_count);
  end if;
  if v_input_tokens + v_output_tokens > 2147483647 then
    raise exception 'agent_usage_exceeds_safe_limits' using errcode = '22003';
  end if;

  v_wallet := public.finalize_agent_task_step_usage(p_job_id, p_task_id, p_user_id, v_job.status);
  if coalesce((v_wallet->>'finalized')::boolean, false) is not true then
    return jsonb_build_object('finalized', false, 'status', 'billing_pending', 'reason', coalesce(v_wallet->>'reason', 'wallet_settlement_pending'), 'wallet', v_wallet);
  end if;

  v_brain := public.brain_finalize_usage(
    p_task_id,
    (v_input_tokens + v_output_tokens)::integer,
    v_job.status
  );

  return jsonb_build_object(
    'finalized', true,
    'status', v_job.status,
    'usage', jsonb_build_object('input_tokens', v_input_tokens, 'output_tokens', v_output_tokens),
    'wallet', v_wallet,
    'brain', v_brain
  );
end;
$function$


-- The step settlement restates it twice, on the argument and on the job row.
CREATE OR REPLACE FUNCTION public.finalize_agent_task_step_usage(p_job_id uuid, p_task_id uuid, p_user_id uuid, p_status text DEFAULT 'completed'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_job public.agent_task_jobs%rowtype;
  v_unknown_count integer;
  v_usage_rows integer;
  v_input_tokens bigint;
  v_output_tokens bigint;
  v_actual_cost bigint;
  v_minimum bigint;
  v_input_rate bigint;
  v_output_rate bigint;
  v_hold_exists boolean := false;
  v_finalized jsonb;
begin
  if coalesce(auth.role(), '') not in ('service_role', 'authenticated') then
    raise exception 'service_role_required' using errcode = '42501';
  end if;
  if not (p_status = any (public.suly_status_set('agent_job_terminal'))) then
    raise exception 'invalid_final_status' using errcode = '22023';
  end if;

  select * into v_job
    from public.agent_task_jobs
   where id = p_job_id and task_id = p_task_id and user_id = p_user_id
   for update;
  if not found then
    raise exception 'agent_job_not_found' using errcode = 'P0002';
  end if;
  if not (v_job.status = any (public.suly_status_set('agent_job_terminal'))) then
    return jsonb_build_object('finalized', false, 'status', 'billing_pending', 'reason', 'job_not_terminal');
  end if;
  if v_job.status <> p_status then
    return jsonb_build_object('finalized', false, 'status', 'billing_pending', 'reason', 'terminal_status_mismatch');
  end if;

  select
    count(*) filter (where usage_status = 'unknown')::integer,
    count(*)::integer,
    coalesce(sum(input_tokens), 0),
    coalesce(sum(output_tokens), 0)
  into v_unknown_count, v_usage_rows, v_input_tokens, v_output_tokens
  from public.agent_step_usage
  where job_id = p_job_id and task_id = p_task_id and user_id = p_user_id;

  if v_unknown_count > 0 then
    return jsonb_build_object(
      'finalized', false,
      'status', 'billing_pending',
      'reason', 'provider_usage_unavailable',
      'unknown_usage_records', v_unknown_count
    );
  end if;

  select exists (
    select 1 from public.suly_credit_holds
     where task_id = p_task_id and user_id = p_user_id and status in ('held', 'settled')
  ) into v_hold_exists;
  if not v_hold_exists then
    return jsonb_build_object('finalized', false, 'status', 'billing_pending', 'reason', 'credit_hold_not_found');
  end if;

  select
    greatest(0, coalesce(minimum_request_credits, 0)),
    greatest(0, coalesce(input_credits_per_1k_tokens, 0)),
    greatest(0, coalesce(output_credits_per_1k_tokens, 0))
  into v_minimum, v_input_rate, v_output_rate
  from public.suly_credit_pricing
  where id = 1;
  if not found then
    return jsonb_build_object('finalized', false, 'status', 'billing_pending', 'reason', 'credit_pricing_unavailable');
  end if;

  -- Price the aggregate once, avoiding a minimum charge or rounding penalty per provider attempt.
  v_actual_cost := case
    when v_usage_rows = 0 or v_input_tokens + v_output_tokens = 0 then 0
    else greatest(
      v_minimum,
      ceil((v_input_tokens::numeric * v_input_rate + v_output_tokens::numeric * v_output_rate) / 1000)::bigint
    )
  end;

  if v_input_tokens > 2147483647 or v_output_tokens > 2147483647 or v_actual_cost > 1000000000 then
    raise exception 'agent_usage_exceeds_safe_limits' using errcode = '22003';
  end if;

  v_finalized := public.finalize_credits(
    p_user_id,
    p_task_id,
    v_actual_cost,
    v_input_tokens::integer,
    v_output_tokens::integer,
    null,
    'agent_step_usage'
  );

  return jsonb_build_object(
    'finalized', coalesce((v_finalized->>'success')::boolean, false),
    'status', p_status,
    'usage', jsonb_build_object(
      'input_tokens', v_input_tokens,
      'output_tokens', v_output_tokens,
      'actual_cost', v_actual_cost
    ),
    'settlement', v_finalized
  );
end;
$function$

-- Rollback: recreate finish_agent_task_job with the literal list, drop function suly_status_set(text),
--   drop table suly_status_sets.
