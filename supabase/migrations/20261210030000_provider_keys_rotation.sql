-- 20261210030000_provider_keys_rotation.sql
--
-- NOT APPLIED. Branch only, part of the batch. Running it changes the live tables.
--
-- The owner's words at 02:04: "a key that stops, its models get swapped to another
-- key". Today the router fetches exactly one key per provider from
-- suly_service_get_provider_api_key(provider_id) and never reads ai_provider_keys,
-- so two Gemini keys, two Groq keys and five OpenRouter keys sit unused while the
-- person is told to wait.
--
-- This migration registers the keys that were verified on 2026-12-10 (one one-token
-- call each, all answered) and adds the two providers that had no row. Nothing else:
-- the project already ships the rotation machinery, and the router now calls it
-- instead of inventing a second copy.
--
-- Already live in the project, unused until this migration fills the registry:
--   suly_service_get_active_provider_key(provider, model) -> configured, key_id,
--     api_key, consecutive_failures   (configured = false means "no registry rows,
--     keep the legacy single key", so an empty registry is never an outage)
--   suly_service_apply_provider_key_failure(key, model, status, code, detail,
--     switches, cooldown)             (records the refusal and moves every model
--     whose live pointer names that key to the next key)
--   suly_service_advance_provider_key, suly_service_get_provider_key_secret,
--   suly_service_list_provider_keys, and the probe pair
-- with ai_provider_keys, ai_provider_key_live (current key per model) and
-- ai_provider_key_events (switch log), all service_role only.
--
-- Every models[] list below is the set that key was measured on. A key is never
-- asked for a model its list does not name, and Agnes lists only its free flash
-- family because every pro model answers 403 with a zero balance.
--
-- Rollback is in the footer, in order.

begin;

-- 1. Providers that had no row. Both speak the OpenAI-compatible shape the router
--    already uses, so no new adapter is involved.
insert into public.ai_providers (name, provider_type, base_url, enabled, priority, api_key_vault_id)
select 'Groq', 'openai_compatible', 'https://api.groq.com/openai/v1', true, 2, null
where not exists (select 1 from public.ai_providers where base_url = 'https://api.groq.com/openai/v1');

insert into public.ai_providers (name, provider_type, base_url, enabled, priority, api_key_vault_id)
select 'OpenRouter', 'openai_compatible', 'https://openrouter.ai/api/v1', true, 3, null
where not exists (select 1 from public.ai_providers where base_url = 'https://openrouter.ai/api/v1');

-- 2. The keys. vault_secret_id is resolved by the deposit name the vault already
--    holds, so no secret value is written anywhere by this file.
do $$
declare
  v_gemini integer; v_groq integer; v_openrouter integer; v_agnes integer;
begin
  select id into v_gemini from public.ai_providers where base_url like '%generativelanguage.googleapis.com%' order by id limit 1;
  select id into v_groq from public.ai_providers where base_url = 'https://api.groq.com/openai/v1';
  select id into v_openrouter from public.ai_providers where base_url = 'https://openrouter.ai/api/v1';
  select id into v_agnes from public.ai_providers where base_url like '%agnes-ai.com%' order by id limit 1;

  insert into public.ai_provider_keys (provider_id, label, account_hint, vault_secret_id, models, priority, status)
  select v.provider_id, v.label, v.account_hint, s.id, v.models, v.priority, 'active'
  from (values
    (v_gemini, 'gemini-1', 'owner@example.com',
      'deposit-gemini-eslammohamedk123450-gmail-com-f0a1731ce6274cbcae61237a43921118', 10,
      array['gemini-4-hydrogen','gemini-3.6-flash','gemini-3.5-flash-lite','gemini-3-flash-preview','gemini-3.1-flash-lite','gemini-3.1-flash-lite-preview','gemini-3.5-flash','gemini-3.7-flash']),
    (v_gemini, 'gemini-2', 'provider.one@example.com',
      'deposit-gemini-pkpl8116-gmail-com-15e01e58358446258a67aef4816f23dd', 20,
      array['gemini-4-hydrogen','gemini-3.6-flash','gemini-3.5-flash-lite','gemini-3-flash-preview','gemini-3.1-flash-lite','gemini-3.1-flash-lite-preview','gemini-3.5-flash','gemini-3.7-flash']),
    (v_groq, 'groq-1', 'owner@example.com',
      'deposit-groq-eslammohamedk123450-gmail-com-5608ab5a4976421989bc6f1d38ef0bc1', 10,
      array['openai/gpt-oss-120b','openai/gpt-oss-20b','openai/gpt-oss-safeguard-20b','qwen/qwen3.8-27b','allam-2-7b']),
    (v_groq, 'groq-2', 'provider.one@example.com',
      'deposit-groq-pkpl8116-gmail-com-c8364dff6df9460c90fd1f35ac19595e', 20,
      array['openai/gpt-oss-120b','openai/gpt-oss-20b','openai/gpt-oss-safeguard-20b','qwen/qwen3.8-27b','allam-2-7b']),
    (v_openrouter, 'openrouter-1', 'owner@example.com',
      'deposit-openrouter-eslammohamedk123450-gmail-com-4141520e028e4662a66ce24920d03eb6', 10,
      array['liquid/lfm-3-1.7b:free','nvidia/nemotron-3.5-super-vl:free','nvidia/nemotron-3.5-lightning:free','nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free','google/gemma-4-26b-a4b-it:free','google/gemma-4-31b-it:free','scaledown/toolcall:free','particle-ai/particle-1:free']),
    (v_openrouter, 'openrouter-2', 'provider.two@example.com',
      'deposit-openrouter-iftfkgygy55-gmail-com-67aaf70fe4f44bd6a05134dae8d0aa2a', 20,
      array['liquid/lfm-3-1.7b:free','nvidia/nemotron-3.5-super-vl:free','nvidia/nemotron-3.5-lightning:free','nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free','google/gemma-4-26b-a4b-it:free','google/gemma-4-31b-it:free','scaledown/toolcall:free','particle-ai/particle-1:free']),
    (v_openrouter, 'openrouter-3', 'provider.one@example.com',
      'deposit-openrouter-pkpl8116-gmail-com-10a4d54190404a95a74d0a398a8f5cbb', 30,
      array['liquid/lfm-3-1.7b:free','nvidia/nemotron-3.5-super-vl:free','nvidia/nemotron-3.5-lightning:free','nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free','google/gemma-4-26b-a4b-it:free','google/gemma-4-31b-it:free','scaledown/toolcall:free','particle-ai/particle-1:free']),
    (v_openrouter, 'openrouter-4', 'provider.three@example.com',
      'deposit-openrouter-qthmwwdh-gmail-com-161983c6f6e947c2be0c4594477b2622', 40,
      array['liquid/lfm-3-1.7b:free','nvidia/nemotron-3.5-super-vl:free','nvidia/nemotron-3.5-lightning:free','nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free','google/gemma-4-26b-a4b-it:free','google/gemma-4-31b-it:free','scaledown/toolcall:free','particle-ai/particle-1:free']),
    (v_openrouter, 'openrouter-5', 'suly-free-2',
      'deposit-openrouter-suly-free-2-c0d4141b56be49e38f949e9fd948580a', 50,
      array['liquid/lfm-3-1.7b:free','nvidia/nemotron-3.5-super-vl:free','nvidia/nemotron-3.5-lightning:free','nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free','google/gemma-4-26b-a4b-it:free','google/gemma-4-31b-it:free','scaledown/toolcall:free','particle-ai/particle-1:free']),
    (v_agnes, 'agnes-1', 'provider.one@example.com',
      'deposit-agnes-pkpl8116-gmail-com-598a80ebfc1b405884f0803e82608657', 10,
      array['agnes-3.0-flash','agnes-2.5-flash','agnes-sys1-1.0']),
    (v_agnes, 'agnes-2', 'provider.four@example.com',
      'deposit-agnes-videocband-gmail-com-37f105f785d244da8367defb83eb8f7d', 20,
      array['agnes-3.0-flash','agnes-2.5-flash','agnes-sys1-1.0'])
  ) as v(provider_id, label, account_hint, secret_name, priority, models)
  join vault.secrets s on s.name = v.secret_name
  where not exists (
    select 1 from public.ai_provider_keys k where k.provider_id = v.provider_id and k.label = v.label
  );
end $$;

commit;

-- ---------------------------------------------------------------------------
-- Rollback. Exact, and in this order.
-- ---------------------------------------------------------------------------
-- begin;
--   delete from public.ai_provider_keys
--    where label in ('gemini-1','gemini-2','groq-1','groq-2','openrouter-1','openrouter-2',
--                    'openrouter-3','openrouter-4','openrouter-5','agnes-1','agnes-2');
--   delete from public.ai_providers
--    where base_url in ('https://api.groq.com/openai/v1', 'https://openrouter.ai/api/v1');
-- commit;
--
-- After the rollback the router is back to one key per provider, exactly as before.
