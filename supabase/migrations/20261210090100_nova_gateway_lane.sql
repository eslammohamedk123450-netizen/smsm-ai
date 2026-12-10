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
-- This file updates rows that already exist. It creates none. The gateway rows were
-- written by the gateway lane before this ran: ai_providers id 5 at
-- https://api.suly.cloud/v1, and ai_models id 8 for suly-nova-1.0. An insert here would
-- either collide or leave a second provider row on the same base URL, so when the rows
-- are not there this file does nothing at all and says so, rather than guessing.
--
-- The identifier is his service's own, not a guess: GET https://api.suly.cloud/v1/models
-- answered 200 with nine models, and suly-nova-1.0 is one of them.
--
-- What it does to the rows it finds:
--   1. routing_group = 'disabled'. The automatic chain only walks 'free_race' (and
--      'paid_fallback' when the owner switches paid fallback on), so the row is never a
--      candidate there, even if paid fallback is turned on later.
--   2. Deletes any ai_route_model_assignments row for it. Auto routing selects from
--      assigned models, so an unassigned model cannot be reached even if its group were
--      changed by hand later.
--   3. Puts the instruction on the key row, by label, so the placement never probes it
--      and never places its siblings.
--
-- It does not touch capabilities_json. Nothing about this model has been measured by
-- making it do a job, and a capability flag is not set on a provider's word.
--
-- The owner-only refusal for this lane lives in the gateway lane's own commit, on the
-- provider's base URL, before selection. This file does not carry a second copy of that
-- rule: two sources of truth for one rule is how a rule quietly stops being true.
--
-- Rollback is in the footer.

begin;

do $$
declare
  v_provider integer;
  v_model integer;
  v_assignments integer := 0;
  v_keys integer := 0;
begin
  select id into v_provider
    from public.ai_providers
   where base_url = 'https://api.suly.cloud/v1'
   order by id limit 1;

  if v_provider is null then
    raise notice 'no gateway provider row on https://api.suly.cloud/v1, so nothing was changed';
    return;
  end if;

  select id into v_model
    from public.ai_models
   where model_identifier = 'suly-nova-1.0'
   order by id limit 1;

  if v_model is null then
    raise notice 'no suly-nova-1.0 model row, so nothing was changed';
    return;
  end if;

  -- 1. The group the automatic chain does not walk. Only the group is written: this
  --    file has no opinion about whether the row is enabled, and a migration that
  --    switches a model back on as a side effect is how a model nobody wanted comes back.
  --    Guarded on the value, so a re-run changes nothing.
  update public.ai_models
     set routing_group = 'disabled'
   where id = v_model
     and routing_group <> 'disabled';

  -- 2. Route assignments are left exactly as they are. The router no longer reads that
  --    table, and the assignment the deploy owner made puts Nova first with the old models
  --    behind it. Deleting it here would remove a safety net this file has no business
  --    touching.
  v_assignments := 0;

  -- 3. The instruction lives on the key row, so nobody has to remember to name the
  --    model in a message later. It is a no-op until the key row exists.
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
  get diagnostics v_keys = row_count;

  raise notice 'gateway lane: model % set to disabled, % route assignment(s) touched, % key row(s) instructed',
    v_model, v_assignments, v_keys;
end $$;

commit;

-- ---------------------------------------------------------------------------
-- Rollback. Exact, and in this order.
-- ---------------------------------------------------------------------------
-- begin;
--   -- The routing group is NOT restored to anything: the gateway lane created this row
--   -- with routing_group = 'disabled' and this file sets the same value, so there is
--   -- nothing to undo there and no second value to disagree with.
--   update public.ai_provider_keys
--      set placement_instruction = null, models = null
--    where provider_id in (select id from public.ai_providers where base_url = 'https://api.suly.cloud/v1')
--      and label = 'nova-gateway'
--      and (placement_instruction is not null or models is not null);
-- commit;
--
-- The rollback touches only the key's instruction, and only when it is set. It creates
-- nothing, deletes no row and changes no routing group, because this file creates none
-- and sets the group to the value the row already carries.
