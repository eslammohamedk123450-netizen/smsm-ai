-- A job with its own hand-set order is that order and nothing else.
--
-- The override branch used to merge the shared '*' rows into every job's order by
-- position, so the chat chain was the five named models followed by the whole shared
-- pool. The owner's instruction is the opposite: the named list, and when a model in
-- it cannot serve, the turn says so instead of quietly falling to a model he did not
-- name. A job with no rows of its own still gets the shared pool, so every other job
-- keeps the behaviour it had.
create or replace function public.suly_service_model_order(p_job text default '*'::text)
returns table(order_position integer, model_identifier text, provider_id integer, provider_name text, band text, score numeric, samples integer, latency_ms_p50 integer, allowance_left integer, widened boolean, reason text)
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_at timestamptz := now();
  v_candidates integer := 0;
  v_returned integer := 0;
  v_step integer;
  v_job_rows integer := 0;
begin
  select count(*) into v_job_rows
    from public.suly_model_order o
   where o.enabled
     and o.job = p_job
     and o.active_from <= v_at
     and (o.active_until is null or v_at < o.active_until);

  select count(*) into v_returned
    from (
      select distinct on (o.order_position) o.order_position
        from public.suly_model_order o
       where o.enabled
         and (o.job = p_job or (o.job = '*' and v_job_rows = 0))
         and o.active_from <= v_at
         and (o.active_until is null or v_at < o.active_until)
         and public.suly_model_is_keyed(o.model_identifier, o.provider_id)
       order by o.order_position, (o.job = p_job) desc
    ) s;
  if v_returned > 0 then
    insert into public.suly_order_decision (job, step, source, candidates, returned, reason)
    values (p_job, 0, 'override', v_returned, v_returned,
            case when v_job_rows > 0 then 'a hand-set order applies to this job'
                 else 'no hand-set order for this job: the shared order applies' end);
    return query
      select (row_number() over (order by s.order_position))::integer,
             s.model_identifier,
             s.provider_id,
             s.provider_name,
             'override'::text,
             null::numeric,
             null::integer,
             null::integer,
             null::integer,
             false,
             case when v_job_rows > 0 then 'hand-set override'
                  else 'shared override' end
        from (
          select distinct on (o.order_position)
                 o.order_position,
                 o.model_identifier,
                 o.provider_id,
                 p.name as provider_name
            from public.suly_model_order o
            left join public.ai_providers p on p.id = o.provider_id
           where o.enabled
             and (o.job = p_job or (o.job = '*' and v_job_rows = 0))
             and o.active_from <= v_at
             and (o.active_until is null or v_at < o.active_until)
             and public.suly_model_is_keyed(o.model_identifier, o.provider_id)
           order by o.order_position, (o.job = p_job) desc
        ) s
       order by s.order_position;
    return;
  end if;

  if not exists (select 1 from public.suly_order_candidates(p_job)) then
    raise exception 'EMPTY_JOB: no enabled, resolvable model exists for job %', p_job
      using errcode = 'P0001',
            hint = 'ai_models has no enabled row whose identifier an active key lists';
  end if;

  with c as (select * from public.suly_order_candidates(p_job)),
       chosen as (select min(step) as step from c)
  select (select count(*) from c) into v_candidates;

  with c as (select * from public.suly_order_candidates(p_job)),
       chosen as (select min(step) as step from c)
  insert into public.suly_order_decision (job, step, source, candidates, returned, reason)
  select p_job, chosen.step, 'computed',
         (select count(*) from c),
         (select count(*) from c where c.step = chosen.step),
         case chosen.step
           when 1 then 'role, health and allowance all present'
           when 2 then 'widened: role and health only, allowance unknown or spent'
           when 3 then 'widened: the role is ignored, a chat-capable model runs the job single-shot'
           else 'widened: emergency, no role, no health, any enabled resolvable model'
         end
    from chosen;

  return query
  with c as (select * from public.suly_order_candidates(p_job)),
       chosen as (select min(step) as step from c)
  select (row_number() over (
            order by
              case when c.score is null then 1 else 0 end,
              c.score desc nulls last,
              c.latency_ms_p50 asc nulls last,
              c.priority desc,
              c.model_identifier asc
          ))::integer,
         c.model_identifier,
         c.provider_id,
         c.provider_name,
         case when c.score is null then 'unscored' else 'scored' end,
         c.score,
         c.samples,
         c.latency_ms_p50,
         c.allowance_left,
         chosen.step > 1,
         case chosen.step
           when 1 then 'role, health and allowance'
           when 2 then 'widened: allowance'
           when 3 then 'widened: role ignored'
           else 'widened: emergency'
         end
    from c
    cross join chosen
   where c.step = chosen.step
   order by 1;
end;
$function$;
