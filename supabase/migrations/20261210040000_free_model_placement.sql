-- 20261210040000_free_model_placement.sql
--
-- NOT APPLIED. Branch only, part of the batch. Running it changes the live tables.
--
-- The owner's words at 02:11: "any provider, look first at the free models it has,
-- look at their strength, and put them in the right place, and decide when it
-- consumes, when it is used, when it is called."
--
-- So this file is the free inventory turned into rows. Every model below was called
-- once on 2026-12-10 between 02:12 and 02:14 with the same prompt: return one JSON
-- object with the capital of Japan, the integer 17*23, a one-line Python expression
-- that reverses a string, and the word rhythm. Score is out of four: parsed, Tokyo,
-- 391, a slice reversal, the exact word. Only 4/4 rows are here. allam-2-7b scored
-- 0/4 (it echoed 17*23 instead of computing it) and is not added.
--
-- Capability flags are measured, never declared:
--   chat        set on every row: all of them answered the prompt.
--   tools       set only on openai/gpt-oss-120b, the one row that completed a tool
--               round trip (search, then fetch by the returned id).
--   vision      set nowhere. Vision stays off per the owner's standing instruction,
--               even for the two rows that were measured reading a picture.
--   read, multi_step_agent, advanced_reasoning and the connector flags are not set:
--               nothing was measured for them on these rows.
--
-- Route placement follows the owner's rule: the model that answers him is the best
-- one free at that moment, and cheap light models carry the routine. So chat starts
-- with 4-hydrogen and the Gemini flashes, and the small fast free models take the
-- worker lane, which is bulk work nobody reads line by line.
--
-- The TokenHarbor free lane is new: the owner said two free models (deepseek flash
-- and minimax). The provider's own list shows four free ids (two deepseek flash
-- versions, two mimo flash versions) and all four answered 4/4. Its paid 95 models
-- still answer 402 behind an empty wallet, so only the four free ids are registered.
--
-- Rollback is in the footer, in order.

begin;

-- 1. TokenHarbor gets a provider row and one key row, because its free lane works.
insert into public.ai_providers (name, provider_type, base_url, enabled, priority, api_key_vault_id)
select 'TokenHarbor', 'openai_compatible', 'https://tokenharbor.ai/v1', true, 4, null
where not exists (select 1 from public.ai_providers where base_url = 'https://tokenharbor.ai/v1');

insert into public.ai_provider_keys (provider_id, label, account_hint, vault_secret_id, models, priority, status)
select p.id, 'tokenharbor-free', 'NOVA', s.id,
  array['deepseek-v4-flash:free','deepseek-v4.1-flash:free','mimo-v2.5:free','mimo-v2.6-flash:free'],
  10, 'active'
from public.ai_providers p
join vault.secrets s on s.name = 'NOVA token'
where p.base_url = 'https://tokenharbor.ai/v1'
  and not exists (
    select 1 from public.ai_provider_keys k where k.provider_id = p.id and k.label = 'tokenharbor-free'
  );

-- 2. The measured free models. One row per model, provider resolved by base_url so
--    this file never guesses a provider id.
do $$
declare
  v_groq integer;
  v_openrouter integer;
  v_tokenharbor integer;
  v_agnes integer;
  v_model integer;
  r record;
begin
  select id into v_groq from public.ai_providers where base_url = 'https://api.groq.com/openai/v1' order by id limit 1;
  select id into v_openrouter from public.ai_providers where base_url = 'https://openrouter.ai/api/v1' order by id limit 1;
  select id into v_tokenharbor from public.ai_providers where base_url = 'https://tokenharbor.ai/v1' order by id limit 1;
  select id into v_agnes from public.ai_providers where base_url like '%agnes-ai.com%' order by id limit 1;

  -- identifier, display name, provider id, priority, context window, timeout,
  -- measured latency, roles, capabilities
  for r in
    select * from (values
      -- Groq: per-minute limits only, no daily cap in the key's headers, so this is
      -- the lane that carries bulk work without starving anything.
      ('qwen/qwen3.8-27b',                  'Qwen 3.8 27B (Groq)',           v_groq,       60, 131072, 20000, 127,
        array['chat','worker','summarizer'], '{"chat": true}'::jsonb),
      ('openai/gpt-oss-20b',                'GPT-OSS 20B (Groq)',            v_groq,       61, 131072, 20000, 375,
        array['chat','worker','summarizer'], '{"chat": true}'::jsonb),
      ('openai/gpt-oss-120b',               'GPT-OSS 120B (Groq)',           v_groq,       50, 131072, 30000, 881,
        array['chat','planner','worker'],    '{"chat": true, "tools": true}'::jsonb),
      ('openai/gpt-oss-safeguard-20b',      'GPT-OSS Safeguard 20B (Groq)',  v_groq,       63, 131072, 20000, 544,
        array['chat','worker'],              '{"chat": true}'::jsonb),
      -- TokenHarbor free lane: long context, tool calling declared by the provider,
      -- measured clean on the prompt. Low and mid tier by the provider's own labels.
      ('deepseek-v4.1-flash:free',          'DeepSeek V4.1 Flash (free)',    v_tokenharbor, 52, 1048576, 30000, 1351,
        array['chat','planner','worker'],    '{"chat": true}'::jsonb),
      ('deepseek-v4-flash:free',            'DeepSeek V4 Flash (free)',      v_tokenharbor, 62, 1000000, 30000, 1800,
        array['chat','worker','summarizer'], '{"chat": true}'::jsonb),
      ('mimo-v2.5:free',                    'MiMo V2.5 (free)',              v_tokenharbor, 53, 1048576, 30000, 3193,
        array['chat','planner','worker'],    '{"chat": true}'::jsonb),
      ('mimo-v2.6-flash:free',              'MiMo V2.6 Flash (free)',        v_tokenharbor, 64, 1048576, 30000, 4394,
        array['chat','worker'],              '{"chat": true}'::jsonb),
      -- OpenRouter free lane. 50 free-model requests per key per day, five keys.
      ('nvidia/nemotron-3.5-super-vl:free', 'Nemotron 3.5 Super VL (free)',  v_openrouter, 56, null, 30000, 2096,
        array['chat','worker'],              '{"chat": true}'::jsonb),
      ('nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
                                            'Nemotron 3 Nano Omni (free)',   v_openrouter, 55, null, 30000, 3133,
        array['chat','planner','worker'],    '{"chat": true}'::jsonb),
      ('meta/muse-ember-1.1:free',          'Muse Ember 1.1 (free)',         v_openrouter, 65, null, 20000, 1527,
        array['chat','worker'],              '{"chat": true}'::jsonb),
      ('liquid/lfm-3-1.7b:free',            'LFM 3 1.7B (free)',             v_openrouter, 66, null, 20000, 2396,
        array['chat','worker','summarizer'], '{"chat": true}'::jsonb),
      ('nvidia/nemotron-3-ultra-550b-a55b:free',
                                            'Nemotron 3 Ultra 550B (free)',  v_openrouter, 67, null, 45000, 5394,
        array['chat','worker'],              '{"chat": true}'::jsonb),
      ('nvidia/nemotron-3.5-lightning:free', 'Nemotron 3.5 Lightning (free)', v_openrouter, 68, null, 45000, 5637,
        array['chat','worker'],              '{"chat": true}'::jsonb),
      ('~recursive/flint-latest:free',      'Flint (free)',                  v_openrouter, 69, null, 45000, 10974,
        array['chat','worker'],              '{"chat": true}'::jsonb),
      -- Agnes flash family: free, and the same provider that generates images.
      ('agnes-3.0-flash',                   'Agnes 3.0 Flash',               v_agnes,      54, null, 20000, 623,
        array['chat','worker','summarizer'], '{"chat": true}'::jsonb),
      ('agnes-2.5-flash',                   'Agnes 2.5 Flash',               v_agnes,      70, null, 20000, 2174,
        array['chat','worker','summarizer'], '{"chat": true}'::jsonb)
    ) as t(identifier, display_name, provider_id, priority, ctx, timeout_ms, latency_ms, roles, caps)
  loop
    if r.provider_id is null then
      raise exception 'provider row missing for %', r.identifier;
    end if;
    if not exists (select 1 from public.ai_models m where m.model_identifier = r.identifier) then
      insert into public.ai_models (
        id, name, provider_id, model_identifier, enabled, priority, routing_group,
        allowed_tiers, capabilities_json, allowed_modes, task_roles, context_window,
        response_timeout_ms, restriction_failure_threshold, restriction_window_minutes
      ) values (
        (select coalesce(max(m.id), 0) + 1 from public.ai_models m),
        r.display_name, r.provider_id, r.identifier, true, r.priority, 'free_race',
        array['free','lite','pro','max'], r.caps, array['chat','agent'], r.roles,
        r.ctx, r.timeout_ms, 3, 60
      );
    end if;
    select m.id into v_model from public.ai_models m where m.model_identifier = r.identifier;
    -- Every role this row was placed on gets its assignment, and nothing else does.
    for i in 1 .. array_length(r.roles, 1) loop
      if r.roles[i] in ('chat','planner','worker','reviewer','summarizer') then
        insert into public.ai_route_model_assignments (route_role, model_id, priority, enabled)
        select r.roles[i], v_model, r.priority, true
        where not exists (
          select 1 from public.ai_route_model_assignments a
          where a.route_role = r.roles[i] and a.model_id = v_model
        );
      end if;
    end loop;
  end loop;
end $$;

commit;

-- ---------------------------------------------------------------------------
-- Rollback. Exact, and in this order.
-- ---------------------------------------------------------------------------
-- begin;
--   delete from public.ai_route_model_assignments
--    where model_id in (select id from public.ai_models where model_identifier in (
--      'qwen/qwen3.8-27b','openai/gpt-oss-20b','openai/gpt-oss-120b','openai/gpt-oss-safeguard-20b',
--      'deepseek-v4.1-flash:free','deepseek-v4-flash:free','mimo-v2.5:free','mimo-v2.6-flash:free',
--      'nvidia/nemotron-3.5-super-vl:free','nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
--      'meta/muse-ember-1.1:free','liquid/lfm-3-1.7b:free','nvidia/nemotron-3-ultra-550b-a55b:free',
--      'nvidia/nemotron-3.5-lightning:free','~recursive/flint-latest:free',
--      'agnes-3.0-flash','agnes-2.5-flash'));
--   delete from public.ai_models where model_identifier in (
--      'qwen/qwen3.8-27b','openai/gpt-oss-20b','openai/gpt-oss-120b','openai/gpt-oss-safeguard-20b',
--      'deepseek-v4.1-flash:free','deepseek-v4-flash:free','mimo-v2.5:free','mimo-v2.6-flash:free',
--      'nvidia/nemotron-3.5-super-vl:free','nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
--      'meta/muse-ember-1.1:free','liquid/lfm-3-1.7b:free','nvidia/nemotron-3-ultra-550b-a55b:free',
--      'nvidia/nemotron-3.5-lightning:free','~recursive/flint-latest:free',
--      'agnes-3.0-flash','agnes-2.5-flash');
--   delete from public.ai_provider_keys where label = 'tokenharbor-free';
--   delete from public.ai_providers where base_url = 'https://tokenharbor.ai/v1';
-- commit;
--
-- After the rollback the pool is Gemini-only again, exactly as before this file.
