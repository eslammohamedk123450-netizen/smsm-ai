-- 20261210090100_nova_gateway_lane.sql
--
-- NOT APPLIED. Branch only, part of the batch. Running it changes the live tables.
--
-- The owner's words at 02:23 and again at 02:28: one special key for our own gateway,
-- placed with one model and only that model, and the whole gateway is a paid lane on
-- his own account. So it is not part of the free pool, it must not enter the rotation,
-- and it must not be picked up by the ordinary chain: a gateway model that the routine
-- chain reaches would quietly spend his money on ordinary traffic.
--
-- The values are his gateway's own, found rather than guessed: the base URL is
-- https://api.suly.cloud/v1 and the identifier is suly-nova-1.0. Their /v1/models
-- answers 401 asking for an sk-suly- bearer key, which is what makes it
-- OpenAI-compatible, and the identifier is listed beside the display name.
--
-- How the lane is kept out of the automatic chain, three separate ways, because one
-- of them alone would not be enough:
--   1. routing_group = 'disabled'. The automatic chain only walks 'free_race' (and
--      'paid_fallback' when the owner switches paid fallback on), so this row is never
--      a candidate there.
--   2. No ai_route_model_assignments row. Auto routing selects from assigned models,
--      so an unassigned model cannot be reached even if its group were changed later.
--   3. The key row carries the instruction, so the placement never probes it and never
--      places its siblings.
-- It still answers when he asks for it by name: a manual request resolves the model by
-- id without a routing-group filter, and only the owner may do that. The router refuses
-- that request for every other account, because it bills his account.
--
-- No probe runs here. Nothing about this lane is measured, because measuring it would
-- cost him money to learn something his own service already told us.
--
-- Rollback is in the footer.

begin;

-- 1. The provider row. One row per base URL, so re-running never makes a second.
insert into public.ai_providers (name, provider_type, base_url, enabled, priority, api_key_vault_id, description)
select 'Suly Nova gateway', 'openai_compatible', 'https://api.suly.cloud/v1', true, 40, null,
       'Paid lane on the owner''s own account. One model, suly-nova-1.0, asked for by name only. Not in the free pool, not in the rotation.'
where not exists (select 1 from public.ai_providers where base_url = 'https://api.suly.cloud/v1');

-- 2. The one model row, and only that one.
do $$
declare
  v_provider integer;
  v_model integer;
begin
  select id into v_provider from public.ai_providers where base_url = 'https://api.suly.cloud/v1' order by id limit 1;
  if v_provider is null then
    raise exception 'the Nova gateway provider row was not created';
  end if;

  if not exists (select 1 from public.ai_models m where m.model_identifier = 'suly-nova-1.0') then
    insert into public.ai_models (
      id, name, provider_id, model_identifier, enabled, priority, routing_group,
      allowed_tiers, capabilities_json, allowed_modes, task_roles, context_window,
      response_timeout_ms, restriction_failure_threshold, restriction_window_minutes
    ) values (
      (select coalesce(max(m.id), 0) + 1 from public.ai_models m),
      'Suly Nova 1.0', v_provider, 'suly-nova-1.0', true, 40, 'disabled',
      array['free','lite','pro','max'], '{"chat": true}'::jsonb, array['chat'], array['chat'],
      null, 60000, 3, 60
    );
  end if;

  select id into v_model from public.ai_models where model_identifier = 'suly-nova-1.0';
  if v_model is null then
    raise exception 'the suly-nova-1.0 model row was not created';
  end if;

  -- 3. Whatever route assignment a previous run may have left, remove it. This model
  --    has no lane in the automatic chain by design.
  delete from public.ai_route_model_assignments where model_id = v_model;

  -- 4. The instruction lives on the key row, so nobody has to remember to name the
  --    model in a message later. It is set on the key when the key exists; the key
  --    itself is added when the secret is in the vault, and this statement is a no-op
  --    until then rather than creating a key row with no secret behind it.
  update public.ai_provider_keys k
     set placement_instruction = jsonb_build_object(
           'models', jsonb_build_array('suly-nova-1.0'),
           'roles', jsonb_build_array('chat'),
           'priority', 40,
           'note', 'Paid lane on his own account. Answers only when he asks for it by name. Never placed by the automatic run and never in the rotation.'
         ),
         models = array['suly-nova-1.0']
   where k.provider_id = v_provider
     and k.label = 'nova-gateway';
end $$;

commit;

-- ---------------------------------------------------------------------------
-- Rollback. Exact, and in this order.
-- ---------------------------------------------------------------------------
-- begin;
--   delete from public.ai_route_model_assignments
--    where model_id in (select id from public.ai_models where model_identifier = 'suly-nova-1.0');
--   delete from public.ai_provider_keys
--    where provider_id in (select id from public.ai_providers where base_url = 'https://api.suly.cloud/v1')
--      and label = 'nova-gateway';
--   delete from public.ai_models where model_identifier = 'suly-nova-1.0';
--   delete from public.ai_providers where base_url = 'https://api.suly.cloud/v1';
-- commit;
--
-- After the rollback the gateway is unknown to the router again: no provider, no model,
-- no key, and no route assignment. Nothing about the free pool was touched either way.
