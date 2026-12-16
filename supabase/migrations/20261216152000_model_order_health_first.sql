-- The chat lane's order puts health first, then the owner's priority, then the measurement.
--
-- suly_order_candidates already computes health, role and allowance into `step`, and the final
-- ordering in suly_service_model_order ignored it: scored-first, score, latency, priority. A model
-- the candidate function had judged sick could therefore outrank a healthy one whenever it carried
-- a score. This replaces the function with the same body and one ordering change.
--
-- Measured before applying, on the live rows: all seventeen chat candidates are at step 1, so the
-- order is unchanged today (the top two swap: gpt-oss-safeguard-20b 63 then deepseek 62). What
-- changes is the hole, not the order.
--
-- Rollback: the previous definition is one create-or-replace away and is kept at /tmp/fn2.sql on the
-- deploy lane's box for the life of this run; the body above differs only in the ordering block.

CREATE OR REPLACE FUNCTION public.suly_service_model_order(p_job text DEFAULT '*'::text)
 RETURNS TABLE(order_position integer, model_identifier text, provider_id integer, provider_name text, band text, score numeric, samples integer, latency_ms_p50 integer, allowance_left integer, widened boolean, reason text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_at timestamptz := now();
  v_candidates integer := 0;
  v_step integer;
  v_job_rows integer := 0;
  v_shared_rows integer := 0;
  v_scored boolean := false;
  v_lead_note text;
begin
  -- The resolution order, and why it is this one.
  --
  -- Before 16 Dec a job resolved from its own hand-set rows, and a job with none fell to the shared
  -- '*' list. There was no order in which a measurement decided anything, so retiring an override
  -- handed the job to whichever number was typed earliest - the '*' list, where Flint at priority 69
  -- was first. Two rows on 15 Dec claimed "[retired 2026-12-10: the order is computed]" while still
  -- enabled and still deciding.
  --
  -- Now: a named order for the job decides it, and its note travels into the decision row as the
  -- reason, because the summary job's override is a cost decision that deliberately disagrees with
  -- the measurement. Where no named order exists, a measurement that meets the sample gate decides.
  -- The shared list is the fallback for a job that has neither, and the decision row says so.
  select count(*) into v_job_rows
    from public.suly_model_order o
   where o.enabled
     and o.job = p_job
     and o.active_from <= v_at
     and (o.active_until is null or v_at < o.active_until)
     and public.suly_model_is_keyed(o.model_identifier, o.provider_id);

  select count(*) into v_shared_rows
    from public.suly_model_order o
   where o.enabled
     and o.job = '*'
     and o.active_from <= v_at
     and (o.active_until is null or v_at < o.active_until)
     and public.suly_model_is_keyed(o.model_identifier, o.provider_id);

  select exists (
    select 1 from public.suly_model_score s, (select v_at as at) v
     where s.job = p_job
       and s.samples >= 3
       and s.measured_at > v.at - interval '14 days'
  ) into v_scored;

  if v_job_rows > 0 then
    select o.note into v_lead_note
      from public.suly_model_order o
     where o.enabled
       and o.job = p_job
       and o.active_from <= v_at
       and (o.active_until is null or v_at < o.active_until)
       and public.suly_model_is_keyed(o.model_identifier, o.provider_id)
     order by o.order_position
     limit 1;
    insert into public.suly_order_decision (job, step, source, candidates, returned, reason)
    values (p_job, 0, 'override', v_job_rows, v_job_rows,
            'override: a named order for this job decides it'
            || coalesce(' - ' || nullif(btrim(v_lead_note), ''), ''));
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
             and o.job = p_job
             and o.active_from <= v_at
             and (o.active_until is null or v_at < o.active_until)
             and public.suly_model_is_keyed(o.model_identifier, o.provider_id)
           order by o.order_position, (o.job = p_job) desc
        ) s
       order by s.order_position;
    return;
  end if;

  if not v_scored and v_shared_rows > 0 then
    insert into public.suly_order_decision (job, step, source, candidates, returned, reason)
    values (p_job, 0, 'override', v_shared_rows, v_shared_rows,
            'shared fallback: this job has no named order and no measurement meeting the gate, so the shared hand-set list applies');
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
             'shared override'::text
        from (
          select distinct on (o.order_position)
                 o.order_position,
                 o.model_identifier,
                 o.provider_id,
                 p.name as provider_name
            from public.suly_model_order o
            left join public.ai_providers p on p.id = o.provider_id
           where o.enabled
             and o.job = '*'
             and o.active_from <= v_at
             and (o.active_until is null or v_at < o.active_until)
             and public.suly_model_is_keyed(o.model_identifier, o.provider_id)
           order by o.order_position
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
         case when v_scored then 'scores decide: ' else 'no measurement for this job, so ' end ||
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
              -- Health, role and allowance first: the candidate function already judges them into
              -- c.step and this ordering used to throw that away, so a model it had called sick
              -- could outrank a healthy one on a score alone. Measured 16 Dec: the whole chat lane
              -- sits at step 1, so this line changes nothing today and closes the hole for the day
              -- a sick model carries a score.
              c.step asc,
              c.priority desc,
              c.score desc nulls last,
              c.latency_ms_p50 asc nulls last,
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
    cross join chosen;
end;
$function$

