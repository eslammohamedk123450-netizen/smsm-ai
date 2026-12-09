-- Regression checks for provider key rotation.
--
-- What must stay true:
--   * no client role can read a key value, and the registry tables are closed to
--     anon entirely;
--   * the only functions that return a secret are service_role-only;
--   * a non-admin cannot register a key, change its status or read the registry;
--   * for one model there is exactly one live pointer, and it moves to the next
--     key assigned to that model, never to a key that does not cover it;
--   * an exhausted chain is recorded instead of silently pointing at a dead key.

do $$
begin
  if has_table_privilege('anon', 'public.ai_provider_keys', 'select')
     or has_table_privilege('anon', 'public.ai_provider_key_live', 'select')
     or has_table_privilege('anon', 'public.ai_provider_key_events', 'select') then
    raise exception 'anonymous clients must not read the provider key registry';
  end if;

  if has_table_privilege('authenticated', 'public.ai_provider_keys', 'insert')
     or has_table_privilege('authenticated', 'public.ai_provider_keys', 'update')
     or has_table_privilege('authenticated', 'public.ai_provider_keys', 'delete') then
    raise exception 'authenticated clients must never write provider keys';
  end if;

  if not has_table_privilege('service_role', 'public.ai_provider_keys', 'select') then
    raise exception 'service_role must read the provider key registry';
  end if;

  if has_function_privilege('anon', 'public.suly_service_get_active_provider_key(integer, text)', 'execute')
     or has_function_privilege('authenticated', 'public.suly_service_get_active_provider_key(integer, text)', 'execute') then
    raise exception 'the active-key resolver returns a credential and must be service_role only';
  end if;

  if has_function_privilege('authenticated', 'public.suly_service_get_provider_key_secret(uuid)', 'execute') then
    raise exception 'the key-secret reader must be service_role only';
  end if;

  if has_function_privilege('authenticated', 'public.suly_admin_register_provider_key(uuid, integer, text, text, text, text[], integer)', 'execute') then
    raise exception 'registering a provider key must be a service_role call behind an admin check';
  end if;

  if has_table_privilege('authenticated', 'public.ai_provider_keys', 'select') = false then
    raise exception 'authenticated admins read the registry through the admin RLS policy';
  end if;

  -- The registry must never grow a column that holds the credential itself.
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name in ('ai_provider_keys', 'ai_provider_key_live', 'ai_provider_key_events')
      and column_name in ('api_key', 'encrypted_key', 'secret', 'key_value', 'credential')
  ) then
    raise exception 'a provider key value must live in Vault, never in a registry column';
  end if;
end;
$$;

-- A non-admin authenticated user cannot read the registry or register a key.
begin;
select set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
do $$
declare
  v_rows integer;
  v_denied boolean := false;
begin
  select count(*) into v_rows from public.ai_provider_keys;
  if v_rows <> 0 then
    raise exception 'a non-admin read % provider key rows through RLS', v_rows;
  end if;

  begin
    perform public.suly_admin_register_provider_key(gen_random_uuid(), 1, 'x', null, 'sk-test-000000', '{}'::text[], 100);
  exception when others then
    if sqlstate = '42501' or sqlerrm ilike '%permission%' or sqlerrm ilike '%administrator%' then
      v_denied := true;
    else
      raise;
    end if;
  end;

  if not v_denied then
    raise exception 'a non-admin registered a provider key';
  end if;
end;
$$;
rollback;

-- Rotation behaviour, against the real functions, rolled back afterwards.
begin;
do $$
declare
  v_provider_id integer;
  v_key_a uuid;
  v_key_b uuid;
  v_key_c uuid;
  v_active record;
  v_next uuid;
begin
  insert into public.ai_providers (name, provider_type, base_url, enabled, priority, timeout_seconds)
  values ('rotation-test', 'openai', 'https://api.openai.com/v1', true, 1, 30)
  returning id into v_provider_id;

  insert into public.ai_provider_keys (provider_id, label, vault_secret_id, models, priority)
  values (v_provider_id, 'key-a', gen_random_uuid(), array['model-one', 'model-two'], 10)
  returning id into v_key_a;

  insert into public.ai_provider_keys (provider_id, label, vault_secret_id, models, priority)
  values (v_provider_id, 'key-b', gen_random_uuid(), array['model-two'], 20)
  returning id into v_key_b;

  insert into public.ai_provider_keys (provider_id, label, vault_secret_id, models, priority)
  values (v_provider_id, 'key-c', gen_random_uuid(), array['model-two'], 30)
  returning id into v_key_c;

  -- The highest priority key that covers the model is the one that serves it.
  select * into v_active from public.suly_service_get_active_provider_key(v_provider_id, 'model-two');
  if v_active.configured is not true or v_active.key_id <> v_key_a then
    raise exception 'model-two did not start on key-a';
  end if;

  -- A quota failure moves the pointer to the next key that covers that model.
  select public.suly_service_apply_provider_key_failure(
    v_key_a, 'model-two', 'quota_exhausted', 'quota_exhausted', 'test', true, 21600
  ) into v_next;
  if v_next <> v_key_b then
    raise exception 'quota failure did not move model-two to key-b (got %)', v_next;
  end if;

  -- model-one has no other key: the chain is exhausted and recorded as such.
  select * into v_active from public.suly_service_get_active_provider_key(v_provider_id, 'model-one');
  if v_active.key_id <> v_key_a then
    raise exception 'model-one should still be on key-a before its failure is recorded';
  end if;
  select public.suly_service_apply_provider_key_failure(
    v_key_a, 'model-one', 'quota_exhausted', 'quota_exhausted', 'test', true, 21600
  ) into v_next;
  if v_next is not null then
    raise exception 'an exhausted chain must not return a key';
  end if;
  if not exists (
    select 1 from public.ai_provider_key_events
    where provider_id = v_provider_id and model_identifier = 'model-one' and event = 'chain_exhausted'
  ) then
    raise exception 'an exhausted chain must be written down';
  end if;

  -- Every switch is written down with the key it came from and the key it went to.
  if not exists (
    select 1 from public.ai_provider_key_events
    where provider_id = v_provider_id and model_identifier = 'model-two'
      and event = 'switch' and from_key_id = v_key_a and to_key_id = v_key_b
  ) then
    raise exception 'the model-two switch was not recorded with both keys';
  end if;

  -- A key in cooldown is not chosen, even when it has the best priority.
  if exists (
    select 1 from public.suly_service_get_active_provider_key(v_provider_id, 'model-two') a
    where a.key_id = v_key_a
  ) then
    raise exception 'a key in cooldown came back before its window closed';
  end if;

  -- A probe that passes restores the key and clears the cooldown.
  perform public.suly_service_record_provider_key_probe(
    v_key_c, 'active', 'ok', '', 120, 42, false, 0
  );
  if not exists (
    select 1 from public.ai_provider_keys where id = v_key_c and status = 'active' and cooldown_until is null
  ) then
    raise exception 'a passing probe did not restore the key';
  end if;
  if not exists (
    select 1 from public.ai_provider_keys where id = v_key_c and last_probe_model_count = 42
  ) then
    raise exception 'the probe did not record the model count it read';
  end if;

  -- A disabled key stays out of the chain.
  perform public.suly_admin_set_provider_key_status(
    (select user_id from public.suly_admins limit 1), v_key_b, 'disabled', 'test'
  );
  if exists (
    select 1 from public.ai_provider_keys where id = v_key_b and status <> 'disabled'
  ) then
    raise exception 'a disabled key was re-enabled without an admin';
  end if;

  -- The owner-facing view names the live key per model and carries no credential.
  if not exists (
    select 1 from public.suly_provider_key_status
    where provider_id = v_provider_id and label = 'key-c' and 'model-two' = any (live_for_models)
  ) then
    raise exception 'the status view does not show the live key for model-two';
  end if;
end;
$$;
rollback;
