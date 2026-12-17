-- supabase/migrations/20261217190000_a_real_success_clears_a_probe_restriction.sql
--
-- Two changes, both from the 2026-12-17 door outage.
--
-- What happened: the scheduled health probe resolves its credential through
-- suly_service_get_provider_api_key, which reads ai_providers.api_key_vault_id. That column is
-- NULL for every provider that moved to the rotation table ai_provider_keys (p6 Groq, p8
-- TokenHarbor), so the probe recorded credential_unavailable against models that were serving
-- traffic, and three consecutive probe failures wrote auto_restricted = true. The router drops
-- auto_restricted models from healthyModels (index.ts:2634), so the planner pool emptied and every
-- agent turn died with "pools=0/0" before its first model call. Five models were restricted at
-- 16:00:15 on 17 Dec; nothing cleared them until they were cleared by hand at 18:33.
--
-- (b) A real successful turn on a model clears its probe-written restriction. A real answer is the
--     only verdict that does not need a probe: if the model answered someone, it is serving. This
--     is a trigger on ai_model_attempt_logs, so it holds for every code path that records a
--     success, not only the one that exists today. It clears only the probe's own restriction
--     sentence; a restriction written by any other cause is left alone.
-- (c) A restricted model is re-probed every 5 minutes instead of 120, and one success clears the
--     restriction instead of two. Before this, a wrongly restricted model stayed down for two
--     hours. With (b) in place the interval only bounds how long a model that is receiving no
--     traffic stays out.
--
-- (a) - the probe reading the router's key instead of api_key_vault_id - is a code change in
-- model-health-check and is not in this migration. Until (a) lands, the probe will keep writing
-- false restrictions; (b) is what makes them cost a single turn instead of an outage.

begin;

-- (b) a real success clears a probe-written restriction.
create or replace function public.suly_clear_probe_restriction_on_success()
returns trigger
language plpgsql
security definer
set search_path = 'pg_catalog', 'public'
as $$
begin
  if new.attempt_status = 'success' and new.model_id is not null then
    update public.ai_model_health
       set auto_restricted = false,
           restriction_reason = null,
           restricted_at = null,
           updated_at = now()
     where model_id = new.model_id
       and auto_restricted = true
       and restriction_reason = 'Scheduled health probe failed three consecutive times.';
    if found then
      update public.ai_model_probe_state
         set consecutive_scheduled_failures = 0,
             updated_at = now()
       where model_id = new.model_id;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists clear_probe_restriction_on_success on public.ai_model_attempt_logs;
create trigger clear_probe_restriction_on_success
after insert on public.ai_model_attempt_logs
for each row execute function public.suly_clear_probe_restriction_on_success();

-- (c) a restricted model is re-probed every 5 minutes, not every 120.
alter table public.ai_router_settings
  alter column restricted_probe_interval_minutes set default 5;

update public.ai_router_settings
   set restricted_probe_interval_minutes = 5
 where id = 1
   and coalesce(restricted_probe_interval_minutes, 120) > 5;

-- (c) one success clears the restriction instead of two.
-- The body of suly_record_model_probe is ~200 lines and only one comparison changes, so this
-- rewrites that comparison in the live definition rather than copying the body and drifting from
-- it. It fails loudly if the expected text is not there, and does nothing if it is already applied.
do $$
declare
  v_def text;
begin
  v_def := pg_get_functiondef(
    'public.suly_record_model_probe(integer,integer,text,text,text,text,integer,text,text)'::regprocedure
  );
  if position('consecutive_scheduled_successes + 1 >= 1' in v_def) > 0 then
    raise notice 'suly_record_model_probe already clears the restriction on one success';
    return;
  end if;
  if position('consecutive_scheduled_successes + 1 >= 2' in v_def) = 0 then
    raise exception 'suly_record_model_probe does not contain the expected comparison (consecutive_scheduled_successes + 1 >= 2); refusing to guess';
  end if;
  execute replace(v_def, 'consecutive_scheduled_successes + 1 >= 2', 'consecutive_scheduled_successes + 1 >= 1');
end;
$$;

commit;
