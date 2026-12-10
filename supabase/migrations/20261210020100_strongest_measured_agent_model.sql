-- 20261210020000_strongest_measured_agent_model.sql
--
-- NOT APPLIED. This file is on the branch only. Running it changes the live
-- routing tables, so it goes live only when the owner says so.
--
-- Why this model: on 2026-12-10 between 01:47 and 01:53 EET every model the
-- project's key lists was called once through the router's own path
-- (.../v1beta/openai/chat/completions), and the working ones were then made to
-- do the four jobs a person asks for: answer, write to a rule, read a picture,
-- and write a script that was executed and passed. gemini-4-hydrogen completed
-- all four and a two-step tool round trip (schema -> tool_calls -> result ->
-- answer quoting the tool result). It has no row yet, which is the only reason
-- the agent cannot use it today.
--
-- One setting changes: the agent's model. That means this row plus the chat
-- route's first assignment. Everything else stays additive: no row is switched
-- off, no route loses its model, and the two rows that serve today step down one
-- priority each and stay in the chain as fallbacks.
--
-- Rollback (bottom of this file, in order):
--   delete the assignment for the new row, put chat back to 6 -> 1, 3 -> 2,
--   4 -> 10, then delete the model row.

begin;

-- 1. The row. Priority 40 is above every existing row (6 sits at 30), which is
--    what makes the picker and the router agree on "strongest first".
insert into public.ai_models (
  name,
  provider_id,
  model_identifier,
  enabled,
  priority,
  routing_group,
  allowed_tiers,
  capabilities_json,
  allowed_modes,
  task_roles,
  context_window,
  response_timeout_ms,
  restriction_failure_threshold,
  restriction_window_minutes
)
select
  'Gemini 4 Hydrogen',
  p.id,
  'gemini-4-hydrogen',
  true,
  40,
  'free_race',
  array['free', 'lite', 'pro', 'max'],
  -- chat, read and tools only: those three were measured. Vision is measured for
  -- the model but stays off the row until the router reads a picture end to end,
  -- and no connector is declared because no connector round trip has run on it.
  '{"chat": true, "read": true, "tools": true}'::jsonb,
  array['chat', 'agent'],
  array['chat', 'worker'],
  1048576,   -- inputTokenLimit reported by the provider for this model
  30000,     -- measured slowest call on this model was 4.7s; 30s leaves room
  3,
  60
from public.ai_providers p
where p.provider_type = 'gemini'
  and not exists (
    select 1 from public.ai_models m where m.model_identifier = 'gemini-4-hydrogen'
  );

-- 2. The route. First choice for chat, which is also the role the agent uses.
insert into public.ai_route_model_assignments (route_role, model_id, priority, enabled)
select 'chat', m.id, 2, true
from public.ai_models m
where m.model_identifier = 'gemini-4-hydrogen'
  and not exists (
    select 1
    from public.ai_route_model_assignments a
    where a.route_role = 'chat' and a.model_id = m.id
  );

-- 3. Absolute priorities, not a shift. A relative "priority + 1" moves every other row
--    down again on every re-run, so the same file applied twice gives two different
--    orders. These are the values this file wants, written as values.
--
--    Nothing here sits at 1, because 1 belongs to Nova. Suly Nova 1.0 is his choice and it
--    holds the first place in the order; hydrogen goes to 2 so the two do not tie, then
--    the flash row at 3, the light row at 4, and the old 3.8 row at 11.
update public.ai_route_model_assignments a
set priority = v.priority
from (values
  ('gemini-4-hydrogen',     2),
  ('gemini-3.6-flash',      3),
  ('gemini-3.5-flash-lite', 4),
  ('gemini-3.8-flash',     11)
) as v(identifier, priority)
where a.route_role = 'chat'
  and a.model_id = (select m.id from public.ai_models m where m.model_identifier = v.identifier)
  and a.priority <> v.priority;

commit;

-- ---------------------------------------------------------------------------
-- Rollback. Exact, and in this order.
-- ---------------------------------------------------------------------------
-- begin;
--   delete from public.ai_route_model_assignments
--    where route_role = 'chat'
--      and model_id = (select id from public.ai_models where model_identifier = 'gemini-4-hydrogen');
--   update public.ai_route_model_assignments set priority = 1
--    where route_role = 'chat' and model_id = 6;
--   update public.ai_route_model_assignments set priority = 2
--    where route_role = 'chat' and model_id = 3;
--   update public.ai_route_model_assignments set priority = 10
--    where route_role = 'chat' and model_id = 4;
--   delete from public.ai_models where model_identifier = 'gemini-4-hydrogen';
-- commit;
--
-- After a rollback the routing is exactly what it was on 2026-12-09: chat 1 -> 6,
-- 2 -> 3, 10 -> 4, planner 1 -> 3.
