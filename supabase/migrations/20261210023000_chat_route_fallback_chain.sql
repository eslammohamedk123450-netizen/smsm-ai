-- 20261210023000_chat_route_fallback_chain.sql
--
-- NOT APPLIED. Branch only, and it goes in with the batch. Running it changes
-- the live routing tables.
--
-- Why: the router already walks the chat route one candidate at a time and moves
-- to the next when a model fails, so a spent daily allowance does not have to end
-- the turn. What it walks is an allowlist, and today that allowlist is two usable
-- rows (6 and 3; 4 is disabled). Five working models sat outside the chain, each
-- with its own 20-a-day allowance, doing nothing.
--
-- This migration puts the measured-working models into the chain, and it fixes
-- the guard that was eating the thing it guards: the preflight probe sent a real
-- max_tokens=1 completion to up to six models on every agent request, so one
-- agent turn could cost seven of the day's allowance. One probe is enough to
-- catch a dead model before the real call.
--
-- Every row added here answered a real call on 2026-12-10 between 01:47 and 01:53
-- EET, and each is a separate daily allowance from the others. Aliases are not
-- added: flash-latest is 3.8-flash's pool and flash-lite-latest is 3.5-flash-lite's,
-- per the provider's own 429 payload, so adding them would promise allowance that
-- does not exist.
--
-- Rollback is in the footer, in order.

begin;

do $$
declare
  v_provider_id integer;
  v_item record;
begin
  select p.id into v_provider_id
  from public.ai_providers p
  where p.provider_type = 'gemini' and p.enabled = true
  order by p.id
  limit 1;

  if v_provider_id is null then
    raise exception 'no enabled gemini provider row';
  end if;

  -- The chain, in the order it is tried. Priorities 1 to 3 belong to the rows the
  -- other migration sets up (4-hydrogen, 3.6-flash, flash-lite); these follow.
  for v_item in
    select * from (values
      ('gemini-3-flash-preview',       'Gemini 3 Flash Preview',       4),
      ('gemini-3.1-flash-lite',        'Gemini 3.1 Flash Lite',        5),
      ('gemini-3.1-flash-lite-preview','Gemini 3.1 Flash Lite Preview',6),
      ('gemini-3.5-flash',             'Gemini 3.5 Flash',             7),
      ('gemini-3.7-flash',             'Gemini 3.7 Flash',             8)
    ) as t(identifier, display_name, route_priority)
  loop
    if not exists (select 1 from public.ai_models m where m.model_identifier = v_item.identifier) then
      insert into public.ai_models (
        id, name, provider_id, model_identifier, enabled, priority, routing_group,
        allowed_tiers, capabilities_json, allowed_modes, task_roles, context_window,
        response_timeout_ms, restriction_failure_threshold, restriction_window_minutes
      )
      values (
        (select coalesce(max(m.id), 0) + 1 from public.ai_models m),
        v_item.display_name,
        v_provider_id,
        v_item.identifier,
        true,
        20,
        'free_race',
        array['free', 'lite', 'pro', 'max'],
        -- chat, read and tools only: those are the capabilities that were measured.
        '{"chat": true, "read": true, "tools": true}'::jsonb,
        array['chat', 'agent'],
        array['chat', 'worker'],
        1048576,
        20000,
        3,
        60
      );
    end if;

    insert into public.ai_route_model_assignments (route_role, model_id, priority, enabled)
    select 'chat', m.id, v_item.route_priority, true
    from public.ai_models m
    where m.model_identifier = v_item.identifier
      and not exists (
        select 1 from public.ai_route_model_assignments a
        where a.route_role = 'chat' and a.model_id = m.id
      );
  end loop;
end $$;

-- One probe catches a dead model; six paid for that in answers.
update public.ai_router_settings
set preflight_probe_max_models = 1
where id = 1 and preflight_probe_max_models <> 1;

commit;

-- ---------------------------------------------------------------------------
-- Rollback. Exact, and in this order.
-- ---------------------------------------------------------------------------
-- begin;
--   update public.ai_router_settings set preflight_probe_max_models = 6 where id = 1;
--   delete from public.ai_route_model_assignments
--    where route_role = 'chat'
--      and model_id in (
--        select id from public.ai_models
--        where model_identifier in (
--          'gemini-3-flash-preview', 'gemini-3.1-flash-lite', 'gemini-3.1-flash-lite-preview',
--          'gemini-3.5-flash', 'gemini-3.7-flash'));
--   delete from public.ai_models
--    where model_identifier in (
--      'gemini-3-flash-preview', 'gemini-3.1-flash-lite', 'gemini-3.1-flash-lite-preview',
--      'gemini-3.5-flash', 'gemini-3.7-flash');
-- commit;
--
-- After both rollbacks (this file and 20261210020000) the routing is what it was
-- on 2026-12-09: chat 1 -> 6, 2 -> 3, 10 -> 4, planner 1 -> 3, preflight 6.
