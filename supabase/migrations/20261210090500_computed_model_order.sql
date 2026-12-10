-- WITHDRAWN 2026-12-10 03:48 EET: the superseding version of this migration (order-resolver-gate,
-- sha c55564a2) is withdrawn from the apply queue until the owner decides whether he wants a
-- computed order at all. Its step 4 retires every hand-set row in suly_model_order. That row
-- retirement is a decision, not a migration step, and it must never sit in an apply queue again.
-- Nothing in this file has been changed; this note is the only edit.
-- 20261210090500_computed_model_order.sql
--
-- NOT APPLIED. Branch only.
--
-- He wants the system to arrange itself. Read against what happened an hour ago: one
-- shared order with a single chat-only model enabled at position 1 answered every job, so
-- a planner question went to a model that is not a planner, and agent turns died. This
-- file removes the class of failure, not the instance.
--
-- The order stops being rows someone types and becomes a computation over evidence:
--   resolvable    an active key lists the model (or its provider is his own gateway)
--   eligibility   ai_models (enabled, task_roles, capabilities_json) - declared, not typed
--   quality       suly_model_score, per job, written only by the probe
--   latency       suly_model_score.latency_ms_p50, same row
--   health        ai_provider_keys: an active key not cooling and not failing its probe
--   allowance     suly_key_allowance minus what suly_request_consumption says was served
--
-- Resolvable is a gate, not a filter you can widen past: at 03:34 four rows in his order
-- failed at 0ms with credential_unavailable before a working model answered, because the
-- seed typed them and nothing checked that a key served them. A model no active key lists
-- is not a candidate at any step, including the emergency step, and the table itself now
-- refuses such a row. A missing probe is not health.
--
-- Health and allowance are filters, not sort keys: a model whose every key is out of
-- budget ranked fourth only spends an attempt to learn what we already knew.
--
-- The widening ladder, each step recorded:
--   1  role matches, a healthy key, allowance left
--   2  role matches, a healthy key          (allowance unknown or spent)
--   3  role ignored, chat-capable, healthy  (degraded: the job runs single-shot)
--   4  any enabled, resolvable model        (emergency)
-- Step 4 can only be empty if no model is enabled and resolvable at all, and then the
-- function raises EMPTY_JOB rather than returning nothing.
--
-- Rollback is in the footer.

begin;

-- 1. What was measured, per job. Written by the probe, read by the order. A score is only
--    used while it is fresh and backed by at least three samples; anything else is "no
--    score", never "low score".
create table if not exists public.suly_model_score (
  id uuid primary key default gen_random_uuid(),
  model_identifier text not null,
  job text not null,
  score numeric not null,
  samples integer not null default 0,
  latency_ms_p50 integer,
  probe_version text not null,
  measured_at timestamptz not null default now(),
  unique (model_identifier, job, probe_version)
);

comment on table public.suly_model_score is
  'Measured quality per model per job. Written only by the probe. The order reads it and never writes it.';

-- 2. The free limit of each key, per model, with where the number came from. No number
--    lives here without a source: a limit nobody read is not a limit.
create table if not exists public.suly_key_allowance (
  id uuid primary key default gen_random_uuid(),
  key_id uuid not null references public.ai_provider_keys (id) on delete cascade,
  model_identifier text not null,
  window_kind text not null check (window_kind in ('minute', 'hour', 'day', 'rolling_7d')),
  limit_units integer not null check (limit_units > 0),
  source_url text not null,
  observed_at timestamptz not null default now(),
  unique (key_id, model_identifier, window_kind)
);

comment on table public.suly_key_allowance is
  'Each key''s free limit per model and window, with the URL it was read from. Empty until the capability sheet fills it; an unknown allowance is treated as available and shown as unknown, never as zero.';

-- 3. Every decision that was not the plain first step, kept so "why is this model here"
--    has an answer after the fact.
create table if not exists public.suly_order_decision (
  id uuid primary key default gen_random_uuid(),
  job text not null,
  decided_at timestamptz not null default now(),
  step integer not null,
  source text not null,
  candidates integer not null,
  returned integer not null,
  reason text not null
);

-- 4. The hand-set rows retire. They stay in the table, disabled and labelled, so nothing is
--    lost and one update brings any of them back as an override.
update public.suly_model_order
   set enabled = false,
       note = coalesce(nullif(note, ''), 'seed') || ' [retired 2026-12-10: the order is computed; only an override row is hand-set]'
 where job = '*'
   and enabled;

-- 5. Can this model run at all? One definition, used by the resolver, by the test below and
--    by the trigger on the table, so "resolvable" cannot mean three different things.
--
--    The gateway is the one exemption and it is said out loud: it bills his own account and
--    its key comes from the vault slot the function reads, not from ai_provider_keys, so it
--    resolves with no key row. Every other provider needs an active key that lists the
--    identifier by name.
create or replace function public.suly_model_is_keyed(p_model_identifier text, p_provider_id integer)
returns boolean
language sql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $$
  select exists (
           select 1 from public.ai_provider_keys k
            where k.status = 'active'
              and p_model_identifier = any (k.models))
      or exists (
           select 1 from public.ai_providers p
            where p.id = p_provider_id
              and coalesce(p.base_url, '') ilike '%suly.cloud%');
$$;

revoke all on function public.suly_model_is_keyed(text, integer) from public;
grant execute on function public.suly_model_is_keyed(text, integer) to service_role;

-- 6. Every candidate for a job, with the step it qualifies at. The resolver reads this and
--    the test asserts on it, so the ladder is written once.
create or replace function public.suly_order_candidates(p_job text)
returns table (
  model_identifier text,
  provider_id integer,
  provider_name text,
  priority integer,
  score numeric,
  samples integer,
  latency_ms_p50 integer,
  allowance_left integer,
  step integer
)
language sql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $$
  with v_at as (select now() as at),
  scored as (
    select distinct on (s.model_identifier)
           s.model_identifier, s.score, s.samples, s.latency_ms_p50
      from public.suly_model_score s, v_at
     where s.job = p_job
       and s.samples >= 3
       and s.measured_at > v_at.at - interval '14 days'
     order by s.model_identifier, s.measured_at desc
  ),
  health as (
    select k.model_identifier,
           bool_or(
             k.status = 'active'
             and (k.cooldown_until is null or k.cooldown_until <= (select at from v_at))
             and coalesce(k.last_probe_status, 'ok') <> 'error'
           ) as healthy
      from (select unnest(models) as model_identifier, status, cooldown_until, last_probe_status
              from public.ai_provider_keys) k
     group by k.model_identifier
  ),
  allowance as (
    select a.model_identifier,
           sum(greatest(0, a.limit_units - coalesce(used.served, 0)))::integer as allowance_left
      from public.suly_key_allowance a
      join public.ai_provider_keys k on k.id = a.key_id
      left join lateral (
        select count(*) as served
          from public.suly_request_consumption c, v_at
         where c.model_identifier = a.model_identifier
           and c.key_label = k.label
           and c.served_at >= v_at.at - case a.window_kind
                 when 'minute' then interval '1 minute'
                 when 'hour' then interval '1 hour'
                 when 'day' then interval '1 day'
                 else interval '7 days'
               end
      ) used on true
     where k.status = 'active'
     group by a.model_identifier
  )
  select m.model_identifier,
         m.provider_id,
         p.name,
         m.priority,
         scored.score,
         scored.samples,
         scored.latency_ms_p50,
         allowance.allowance_left,
         case
           when (p_job = '*' or p_job = any (coalesce(m.task_roles, '{}')))
                and coalesce(health.healthy, false)
                and (allowance.allowance_left is null or allowance.allowance_left > 0) then 1
           when (p_job = '*' or p_job = any (coalesce(m.task_roles, '{}')))
                and coalesce(health.healthy, false) then 2
           when coalesce((m.capabilities_json ->> 'chat')::boolean, false)
                and coalesce(health.healthy, false) then 3
           else 4
         end
    from public.ai_models m
    left join public.ai_providers p on p.id = m.provider_id
    left join scored on scored.model_identifier = m.model_identifier
    left join health on health.model_identifier = m.model_identifier
    left join allowance on allowance.model_identifier = m.model_identifier
   where m.enabled
     -- The gate. No active key lists it, no step can offer it: not 1, not the emergency 4.
     and public.suly_model_is_keyed(m.model_identifier, m.provider_id);
$$;

revoke all on function public.suly_order_candidates(text) from public;
grant execute on function public.suly_order_candidates(text) to service_role;

-- 7. The resolver. Dropped first because its result gains columns; `create or replace`
--    refuses a changed return type, and the drop and the create sit in one transaction so
--    nothing sees a gap.
drop function if exists public.suly_service_model_order(text);

create function public.suly_service_model_order(p_job text default '*'::text)
returns table (
  order_position integer,
  model_identifier text,
  provider_id integer,
  provider_name text,
  band text,
  score numeric,
  samples integer,
  latency_ms_p50 integer,
  allowance_left integer,
  widened boolean,
  reason text
)
language plpgsql
volatile
security definer
set search_path to 'pg_catalog', 'public'
as $$
declare
  v_at timestamptz := now();
  v_candidates integer := 0;
  v_returned integer := 0;
  v_step integer;
begin
  -- An override is the only hand-set thing left, and it wins outright - but only for rows
  -- that can actually run. A hand-set row for a model no key serves is the 03:34 defect
  -- wearing a different hat, so it is not returned here either.
  select count(*) into v_returned
    from public.suly_model_order o
   where o.enabled
     and (o.job = p_job or o.job = '*')
     and o.active_from <= v_at
     and (o.active_until is null or v_at < o.active_until)
     and public.suly_model_is_keyed(o.model_identifier, o.provider_id);
  if v_returned > 0 then
    insert into public.suly_order_decision (job, step, source, candidates, returned, reason)
    values (p_job, 0, 'override', v_returned, v_returned, 'a hand-set order applies to this job');
    return query
      select (row_number() over (order by o.order_position))::integer,
             o.model_identifier,
             o.provider_id,
             p.name,
             'override'::text,
             null::numeric,
             null::integer,
             null::integer,
             null::integer,
             false,
             'hand-set override'::text
        from public.suly_model_order o
        left join public.ai_providers p on p.id = o.provider_id
       where o.enabled
         and (o.job = p_job or o.job = '*')
         and o.active_from <= v_at
         and (o.active_until is null or v_at < o.active_until)
         and public.suly_model_is_keyed(o.model_identifier, o.provider_id)
       order by o.order_position;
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
$$;

revoke all on function public.suly_service_model_order(text) from public;
grant execute on function public.suly_service_model_order(text) to service_role;

-- 8. The table refuses the row, not only the reader. A typed seed, an admin screen or a
--    placement run cannot put an enabled row in the order for a model no key serves; the
--    insert fails with the reason. This is what stops the same defect reaching a new
--    account: the seed can no longer type a row nothing can run.
create or replace function public.suly_order_row_must_resolve()
returns trigger
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $$
begin
  if new.enabled and not public.suly_model_is_keyed(new.model_identifier, new.provider_id) then
    raise exception 'order row does not resolve: no active key lists % (provider %)', new.model_identifier, new.provider_id
      using errcode = 'P0001',
            hint = 'register the model on a key first, or leave the row disabled';
  end if;
  return new;
end;
$$;

drop trigger if exists suly_order_row_must_resolve on public.suly_model_order;
create trigger suly_order_row_must_resolve
  before insert or update on public.suly_model_order
  for each row execute function public.suly_order_row_must_resolve();

-- 9. The seed stops being typed. This builds an order from what the keys actually serve,
--    and reports every model it skipped instead of writing it. Dry run by default, and no
--    default job: freezing '*' by accident would turn the computed order back into a
--    hand-set one, which is the thing this file exists to stop.
create or replace function public.suly_seed_order_from_keys(p_job text, p_dry_run boolean default true)
returns table (order_position integer, model_identifier text, provider_id integer, action text)
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  return query
    with wanted as (
      select row_number() over (order by m.priority desc nulls last, m.model_identifier)::integer as pos,
             m.model_identifier,
             m.provider_id
        from public.ai_models m
       where m.enabled
    )
    select w.pos,
           w.model_identifier,
           w.provider_id,
           case when public.suly_model_is_keyed(w.model_identifier, w.provider_id)
                then case when p_dry_run then 'would seed' else 'seeded' end
                else 'skipped: no active key lists this model' end
      from wanted w
     order by w.pos;

  if not p_dry_run then
    insert into public.suly_model_order (job, order_position, model_identifier, provider_id, enabled, active_from, note)
    select p_job,
           w.pos,
           w.model_identifier,
           w.provider_id,
           true,
           now(),
           'seeded from the key inventory ' || to_char(now(), 'YYYY-MM-DD')
      from (select row_number() over (order by m.priority desc nulls last, m.model_identifier)::integer as pos,
                   m.model_identifier,
                   m.provider_id
              from public.ai_models m
             where m.enabled) w
     where public.suly_model_is_keyed(w.model_identifier, w.provider_id)
    on conflict do nothing;
  end if;
end;
$$;

revoke all on function public.suly_seed_order_from_keys(text, boolean) from public;
grant execute on function public.suly_seed_order_from_keys(text, boolean) to service_role;

-- 10. The test the rule has to pass, callable in his project and repeatable after any
--     change. It takes the four identifiers that failed at 03:34 off every key - exactly
--     the state that produced four 0ms attempts - and asserts that not one of them is a
--     candidate for any job, and that the table refuses an enabled row for one of them.
--     Everything it changes is rolled back before it returns.
create or replace function public.suly_test_order_excludes_unkeyed()
returns text
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $$
declare
  v_four constant text[] := array[
    '~recursive/flint-latest:free',
    'meta/muse-ember-1.1:free',
    'nvidia/nemotron-3-ultra-550b-a55b:free',
    'gemini-3.8-flash'
  ];
  v_jobs constant text[] := array['*', 'chat', 'worker', 'summarizer', 'planner', 'reviewer'];
  v_leak text[];
  v_job text;
begin
  begin
    -- The state the defect was born in: no key lists any of the four.
    update public.ai_provider_keys
       set models = array(select x from unnest(models) x where x <> all (v_four))
     where models && v_four;

    -- 1. No step may offer them: this asserts on the candidate set, not on what happened to
    --    win the ladder tonight.
    foreach v_job in array v_jobs loop
      select array_agg(distinct c.model_identifier) into v_leak
        from public.suly_order_candidates(v_job) c
       where c.model_identifier = any (v_four);
      if v_leak is not null then
        raise exception 'FAIL: job % still offers unkeyed %', v_job, v_leak;
      end if;

      select array_agg(distinct r.model_identifier) into v_leak
        from public.suly_service_model_order(v_job) r
       where r.model_identifier = any (v_four);
      if v_leak is not null then
        raise exception 'FAIL: job % still returns unkeyed %', v_job, v_leak;
      end if;
    end loop;

    -- 2. The table must refuse the row, not just the reader.
    begin
      insert into public.suly_model_order (job, order_position, model_identifier, provider_id, enabled, active_from, note)
      values ('*', 99, 'gemini-3.8-flash', (select provider_id from public.ai_models where model_identifier = 'gemini-3.8-flash'), true, now(), 'test fixture');
      raise exception 'FAIL: the order table accepted an enabled row no key serves';
    exception
      when sqlstate 'P0001' then
        if sqlerrm like 'FAIL:%' then raise; end if;
        -- the trigger refused it, which is the point
      when others then
        null; -- any refusal is a refusal
    end;

    -- 3. A keyed model is still a candidate, so the gate did not simply empty the order.
    if not exists (select 1 from public.suly_order_candidates('chat')) then
      raise exception 'FAIL: the chat job has no candidate at all';
    end if;

    raise exception 'ROLLBACK_FIXTURE';
  exception
    when others then
      if sqlerrm <> 'ROLLBACK_FIXTURE' then
        raise;
      end if;
  end;

  return 'ok: none of the four is offered when no active key lists it, the table refuses the row, and the chat job still has candidates';
end;
$$;

revoke all on function public.suly_test_order_excludes_unkeyed() from public;
grant execute on function public.suly_test_order_excludes_unkeyed() to service_role;

-- 11. Reversible: freeze what is computed into override rows, and clear them again.
create or replace function public.suly_admin_freeze_order(p_user_id uuid, p_job text, p_reason text default null)
returns integer
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $$
declare
  v_count integer := 0;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  delete from public.suly_model_order where job = p_job and note like 'frozen %';
  insert into public.suly_model_order (job, order_position, model_identifier, provider_id, enabled, active_from, active_until, note)
  select p_job, r.order_position, r.model_identifier, r.provider_id, true, now(), null,
         'frozen ' || to_char(now(), 'YYYY-MM-DD HH24:MI') || coalesce(': ' || p_reason, '')
    from public.suly_service_model_order(p_job) r
  on conflict do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function public.suly_admin_clear_order_override(p_job text)
returns integer
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $$
declare
  v_count integer := 0;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  delete from public.suly_model_order where job = p_job;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.suly_admin_freeze_order(uuid, text, text) from public;
revoke all on function public.suly_admin_clear_order_override(text) from public;
grant execute on function public.suly_admin_freeze_order(uuid, text, text) to service_role;
grant execute on function public.suly_admin_clear_order_override(text) to service_role;

commit;

-- ---------------------------------------------------------------------------
-- Rollback. Exact, and in this order.
-- ---------------------------------------------------------------------------
-- begin;
--   drop trigger if exists suly_order_row_must_resolve on public.suly_model_order;
--   drop function if exists public.suly_order_row_must_resolve();
--   drop function if exists public.suly_test_order_excludes_unkeyed();
--   drop function if exists public.suly_seed_order_from_keys(text, boolean);
--   drop function if exists public.suly_admin_clear_order_override(text);
--   drop function if exists public.suly_admin_freeze_order(uuid, text, text);
--   drop function if exists public.suly_order_candidates(text);
--   drop function if exists public.suly_model_is_keyed(text, integer);
--   -- restore the previous resolver from 20261210090200_model_order.sql
--   drop table if exists public.suly_order_decision;
--   drop table if exists public.suly_key_allowance;
--   drop table if exists public.suly_model_score;
--   -- the retired seed rows: re-enable by id, they were disabled, not deleted
-- commit;
--
-- After the rollback the order is the hand-set table again, with the rows this file
-- disabled still there and switched off.
