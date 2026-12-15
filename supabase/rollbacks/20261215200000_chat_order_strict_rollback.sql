-- Rollback for 20261215200000_chat_order_strict.sql.
-- Restores the order resolver exactly as it stood before the strict-order change: the
-- override branch merges the shared '*' rows into every job again. Captured from the
-- live function at 2026-12-15 17:24 EET before the migration was applied.

CREATE OR REPLACE FUNCTION public.suly_service_model_order(p_job text DEFAULT '*'::text)
 RETURNS TABLE(order_position integer, model_identifier text, provider_id integer, provider_name text, band text, score numeric, samples integer, latency_ms_p50 integer, allowance_left integer, widened boolean, reason text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_at timestamptz := now();
  v_candidates integer := 0;
  v_returned integer := 0;
  v_step integer;
begin
  -- An override is the only hand-set thing left, and it wins outright - but only for rows
  -- that can actually run. A hand-set row for a model no key serves is the 03:34 defect
  -- wearing a different hat, so it is not returned here either.
  -- One row per position, and the job's own row beats the shared '*' row on the same
  -- position. That is the rule the table always had and the rule _shared/model_order.ts
  -- mirrors; concatenating the two sets instead would push a job's rows behind the shared
  -- ones and offer the same model twice.
  select count(*) into v_returned
    from (
      select distinct on (o.order_position) o.order_position
        from public.suly_model_order o
       where o.enabled
         and (o.job = p_job or o.job = '*')
         and o.active_from <= v_at
         and (o.active_until is null or v_at < o.active_until)
         and public.suly_model_is_keyed(o.model_identifier, o.provider_id)
       order by o.order_position, (o.job = p_job) desc
    ) s;
  if v_returned > 0 then
    insert into public.suly_order_decision (job, step, source, candidates, returned, reason)
    values (p_job, 0, 'override', v_returned, v_returned, 'a hand-set order applies to this job');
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
             'hand-set override'::text
        from (
          select distinct on (o.order_position)
                 o.order_position,
                 o.model_identifier,
                 o.provider_id,
                 p.name as provider_name
            from public.suly_model_order o
            left join public.ai_providers p on p.id = o.provider_id
           where o.enabled
             and (o.job = p_job or o.job = '*')
             and o.active_from <= v_at
             and (o.active_until is null or v_at < o.active_until)
             and public.suly_model_is_keyed(o.model_identifier, o.provider_id)
           order by o.order_position, (o.job = p_job) desc
        ) s
       order by s.order_position;
    return;
  end if;

  -- Everything else is computed. Step 4 can only be empty if no model is enabled and
  -- resolvable at all, and that is the one case where there is genuinely no answer: say so
  -- instead of returning nothing and letting the turn die further down.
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
$function$
;
