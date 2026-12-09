-- Regression: the user secret vault is write-only, its capture and permission
-- links are single-use, one user's vault is unreachable from another user's
-- session, allow-once really expires, allow-always really persists, and a
-- secret that hits its usage ceiling stops working instead of failing open.
--
-- Run against a database that already has both vault migrations applied, with
-- two active auth users present. The whole script runs in one transaction and
-- rolls back.

begin;

select set_config('test.vault_user_one', (
  select u.id::text from auth.users u order by u.created_at, u.id limit 1
), true);
select set_config('test.vault_user_two', (
  select u.id::text from auth.users u
  where u.id::text <> coalesce(current_setting('test.vault_user_one', true), '')
  order by u.created_at, u.id limit 1
), true);

do $precheck$
begin
  if coalesce(current_setting('test.vault_user_one', true), '') = ''
     or coalesce(current_setting('test.vault_user_two', true), '') = '' then
    raise exception 'two auth users are required for the vault regression';
  end if;
end;
$precheck$;

-- ---------------------------------------------------------------------------
-- Proof 1 (static): no client role holds any path to a stored value.
-- ---------------------------------------------------------------------------
do $privileges$
declare
  v_signature text;
  v_fn text;
begin
  if has_table_privilege('anon', 'public.user_vault_entries', 'select')
     or has_table_privilege('anon', 'public.user_vault_links', 'select')
     or has_table_privilege('anon', 'public.user_vault_grants', 'select') then
    raise exception 'anon must not read vault tables';
  end if;

  if has_table_privilege('authenticated', 'public.user_vault_entries', 'select')
     or has_table_privilege('authenticated', 'public.user_vault_links', 'select')
     or has_table_privilege('authenticated', 'public.user_vault_grants', 'select')
     or has_table_privilege('authenticated', 'public.user_vault_permission_requests', 'select')
     or has_table_privilege('authenticated', 'public.user_vault_entries', 'insert')
     or has_table_privilege('authenticated', 'public.user_vault_entries', 'update') then
    raise exception 'authenticated must reach the vault only through its functions';
  end if;

  if has_table_privilege('authenticated', 'vault.decrypted_secrets', 'select')
     or has_table_privilege('anon', 'vault.decrypted_secrets', 'select') then
    raise exception 'client roles must not read decrypted secrets';
  end if;

  foreach v_fn in array array[
    'public.suly_service_vault_use_secret(uuid, text, text)',
    'public.suly_service_vault_issue_link(uuid, text, text, text[], text, integer, integer)',
    'public.suly_service_vault_request_permission(uuid, text, text, text, integer)',
    'public.suly_service_vault_list(uuid)',
    'public.suly_service_vault_list_grants(uuid)'
  ]
  loop
    if has_function_privilege('authenticated', v_fn, 'execute') then
      raise exception 'client role can execute a server-only vault function: %', v_fn;
    end if;
  end loop;

  if has_function_privilege('authenticated', 'public.suly_vault_issue_link_internal(uuid, text, text, text, text[], integer, integer, uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.suly_vault_request_permission_internal(uuid, text, text, text, integer, uuid)', 'execute') then
    raise exception 'the internal vault helpers must not be callable by clients';
  end if;

  if has_function_privilege('anon', 'public.suly_vault_redeem(text, text)', 'execute')
     or has_function_privilege('anon', 'public.suly_vault_list_self()', 'execute') then
    raise exception 'anonymous callers must not reach the vault functions';
  end if;

  -- No client-facing function may even describe a value-shaped result.
  foreach v_fn in array array[
    'public.suly_vault_redeem(text, text)',
    'public.suly_vault_list_self()',
    'public.suly_vault_preview_link(text)',
    'public.suly_vault_answer_permission(text, text)',
    'public.suly_vault_preview_permission(text)',
    'public.suly_vault_list_grants_self()',
    'public.suly_vault_list_permission_requests_self()'
  ]
  loop
    v_signature := pg_get_function_result(v_fn::regprocedure);
    if v_signature ~* '(decrypted|_secret|token|api_key)' then
      raise exception '% returns value-shaped columns: %', v_fn, v_signature;
    end if;
  end loop;
end;
$privileges$;

-- ---------------------------------------------------------------------------
-- Capturing a secret through a link
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config(
  'request.jwt.claims',
  jsonb_build_object('sub', current_setting('test.vault_user_one'), 'role', 'authenticated')::text,
  true
);

select set_config('test.vault_token_one', (
  select l.link_token
  from public.suly_vault_issue_link(
    'openai_api_key', 'OpenAI API key', array['openai.chat'], 'regression slot', 3, 15
  ) l
), true);

do $preview$
declare
  v_state text;
  v_label text;
  v_actions text[];
  v_max integer;
begin
  select p.link_state, p.label, p.allowed_actions, p.max_uses
    into v_state, v_label, v_actions, v_max
  from public.suly_vault_preview_link(current_setting('test.vault_token_one')) p;

  if v_state is distinct from 'open' then
    raise exception 'a fresh link should preview as open, got %', coalesce(v_state, 'nothing');
  end if;
  if v_label is distinct from 'OpenAI API key' then
    raise exception 'preview returned the wrong label: %', coalesce(v_label, 'nothing');
  end if;
  if v_actions is distinct from array['openai.chat'] or v_max is distinct from 3 then
    raise exception 'preview lost the scope or the ceiling: % / %', v_actions, v_max;
  end if;
end;
$preview$;

do $unknown_token$
declare
  v_rows integer;
begin
  select count(*) into v_rows from public.suly_vault_preview_link(repeat('a', 64));
  if v_rows <> 0 then
    raise exception 'an unknown token must preview as nothing, not as a link';
  end if;
end;
$unknown_token$;

select set_config('test.vault_redeemed_slot', (
  select r.slot_key
  from public.suly_vault_redeem(current_setting('test.vault_token_one'), 'sk-regression-value-0001') r
), true);

do $after_redeem$
begin
  if current_setting('test.vault_redeemed_slot', true) is distinct from 'openai_api_key' then
    raise exception 'redeem did not report the slot it filled';
  end if;
end;
$after_redeem$;

do $list_self$
declare
  v_row record;
  v_count integer;
begin
  select count(*) into v_count from public.suly_vault_list_self();
  if v_count <> 1 then
    raise exception 'the owner should see exactly one vault entry, saw %', v_count;
  end if;

  select * into v_row from public.suly_vault_list_self() limit 1;
  if v_row.slot_key <> 'openai_api_key'
     or v_row.has_value is not true
     or v_row.max_uses <> 3
     or v_row.uses_count <> 0
     or v_row.allowed_actions <> array['openai.chat'] then
    raise exception 'the owner listing lost the slot, its scope or its ceiling';
  end if;
end;
$list_self$;

-- The owner cannot call the value-reading function even knowing its name.
do $client_cannot_read$
begin
  begin
    perform public.suly_service_vault_use_secret(
      current_setting('test.vault_user_one')::uuid, 'openai_api_key', 'openai.chat'
    );
    raise exception 'authenticated executed the value-reading function';
  exception
    when insufficient_privilege then null;
  end;
end;
$client_cannot_read$;

-- ---------------------------------------------------------------------------
-- Proof 1 (behavioural): the value did land, and only the service role can
-- read it back - through a function that also enforces permission and ceiling.
-- ---------------------------------------------------------------------------
reset role;

do $value_landed$
declare
  v_stored integer;
begin
  select count(*) into v_stored
  from public.user_vault_entries e
  join vault.decrypted_secrets d on d.id = e.vault_secret_id
  where e.user_id = current_setting('test.vault_user_one')::uuid
    and e.slot_key = 'openai_api_key'
    and d.decrypted_secret = 'sk-regression-value-0001';

  if v_stored <> 1 then
    raise exception 'the captured value did not reach the vault';
  end if;

  if exists (
    select 1 from information_schema.columns c
    where c.table_schema = 'public'
      and c.table_name = 'user_vault_entries'
      and c.column_name ~* '(secret|token|value)'
      and c.column_name <> 'vault_secret_id'
  ) then
    raise exception 'user_vault_entries grew a value-bearing column';
  end if;
end;
$value_landed$;

-- Fail closed: a stored secret with no grant is not usable.
set local role service_role;
select set_config('request.jwt.claims', jsonb_build_object('role', 'service_role')::text, true);

do $no_grant_no_value$
begin
  begin
    perform public.suly_service_vault_use_secret(
      current_setting('test.vault_user_one')::uuid, 'openai_api_key', 'openai.chat'
    );
    raise exception 'a secret was used with no permission granted';
  exception
    when insufficient_privilege then null;
  end;

  begin
    perform public.suly_service_vault_use_secret(
      current_setting('test.vault_user_one')::uuid, 'openai_api_key', 'openai.embeddings'
    );
    raise exception 'a secret was used for an action it was never scoped for';
  exception
    when insufficient_privilege then null;
  end;
end;
$no_grant_no_value$;

-- ---------------------------------------------------------------------------
-- Proof 2: the capture link dies after use.
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config(
  'request.jwt.claims',
  jsonb_build_object('sub', current_setting('test.vault_user_one'), 'role', 'authenticated')::text,
  true
);

do $second_use_rejected$
begin
  begin
    perform public.suly_vault_redeem(current_setting('test.vault_token_one'), 'sk-regression-value-0002');
    raise exception 'a used link was accepted a second time';
  exception
    when sqlstate '22023' then null;
  end;
end;
$second_use_rejected$;

select set_config('test.vault_token_expiring', (
  select l.link_token
  from public.suly_vault_issue_link('github_pat', 'GitHub token', array['github.repo.read'], null, 10, 15) l
), true);

reset role;
update public.user_vault_links l
   set created_at = now() - interval '2 hours',
       expires_at = now() - interval '1 hour'
 where l.token_hash = encode(extensions.digest(current_setting('test.vault_token_expiring'), 'sha256'), 'hex');

set local role authenticated;
do $expired_rejected$
begin
  begin
    perform public.suly_vault_redeem(current_setting('test.vault_token_expiring'), 'ghp-regression-value');
    raise exception 'an expired link was accepted';
  exception
    when sqlstate '22023' then null;
  end;
end;
$expired_rejected$;

select set_config('test.vault_token_stale', (
  select l.link_token from public.suly_vault_issue_link('slack_bot_token', 'Slack bot token', array['slack.post'], null, 10, 15) l
), true);
select set_config('test.vault_token_fresh', (
  select l.link_token from public.suly_vault_issue_link('slack_bot_token', 'Slack bot token', array['slack.post'], null, 10, 15) l
), true);

do $replaced_rejected$
begin
  begin
    perform public.suly_vault_redeem(current_setting('test.vault_token_stale'), 'xoxb-regression-value');
    raise exception 'a superseded link was accepted';
  exception
    when sqlstate '22023' then null;
  end;
end;
$replaced_rejected$;

-- ---------------------------------------------------------------------------
-- Proof 3: allow-once is used once and then expires.
-- ---------------------------------------------------------------------------
select set_config('test.vault_request_once', (
  select r.request_token
  from public.suly_vault_request_permission('openai_api_key', 'openai.chat', 'answer one question', 15) r
), true);

do $permission_preview$
declare
  v_row record;
begin
  select * into v_row from public.suly_vault_preview_permission(current_setting('test.vault_request_once'));
  if v_row.request_state is distinct from 'open' then
    raise exception 'a fresh permission request should be open, got %', coalesce(v_row.request_state, 'nothing');
  end if;
  if v_row.action_key is distinct from 'openai.chat' or v_row.max_uses <> 3 then
    raise exception 'permission preview lost the action or the ceiling';
  end if;
end;
$permission_preview$;

do $allow_once$
declare
  v_row record;
begin
  select * into v_row
  from public.suly_vault_answer_permission(current_setting('test.vault_request_once'), 'once');
  if v_row.scope is distinct from 'once' or v_row.uses_limit <> 1 then
    raise exception 'allow once should create a single-use grant, got % / %', v_row.scope, v_row.uses_limit;
  end if;
  if v_row.expires_at is null then
    raise exception 'allow once must carry an expiry, not live forever';
  end if;
  perform set_config('test.vault_grant_once', v_row.grant_id::text, true);
end;
$allow_once$;

reset role;
set local role service_role;
select set_config('request.jwt.claims', jsonb_build_object('role', 'service_role')::text, true);

do $once_first_use$
declare
  v_value text;
begin
  v_value := public.suly_service_vault_use_secret(
    current_setting('test.vault_user_one')::uuid, 'openai_api_key', 'openai.chat'
  );
  if v_value is distinct from 'sk-regression-value-0001' then
    raise exception 'the granted use did not return the stored value';
  end if;
end;
$once_first_use$;

do $once_second_use$
begin
  begin
    perform public.suly_service_vault_use_secret(
      current_setting('test.vault_user_one')::uuid, 'openai_api_key', 'openai.chat'
    );
    raise exception 'allow once survived its first use';
  exception
    when insufficient_privilege then null;
  end;
end;
$once_second_use$;

-- An unused allow-once grant also dies on its own clock.
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  jsonb_build_object('sub', current_setting('test.vault_user_one'), 'role', 'authenticated')::text,
  true
);

select set_config('test.vault_request_clock', (
  select r.request_token
  from public.suly_vault_request_permission('openai_api_key', 'openai.chat', 'clock test', 15) r
), true);

do $allow_once_clock$
declare
  v_grant uuid;
begin
  select g.grant_id into v_grant
  from public.suly_vault_answer_permission(current_setting('test.vault_request_clock'), 'once') g;
  perform set_config('test.vault_grant_clock', v_grant::text, true);
end;
$allow_once_clock$;

reset role;
update public.user_vault_grants g
   set expires_at = now() - interval '1 minute'
 where g.id = current_setting('test.vault_grant_clock')::uuid;

set local role service_role;
select set_config('request.jwt.claims', jsonb_build_object('role', 'service_role')::text, true);

do $expired_grant_refused$
begin
  begin
    perform public.suly_service_vault_use_secret(
      current_setting('test.vault_user_one')::uuid, 'openai_api_key', 'openai.chat'
    );
    raise exception 'an expired allow-once grant was honoured';
  exception
    when insufficient_privilege then null;
  end;
end;
$expired_grant_refused$;

-- ---------------------------------------------------------------------------
-- Proof 4: allow-always persists until revoked or the ceiling stops it.
-- ---------------------------------------------------------------------------
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  jsonb_build_object('sub', current_setting('test.vault_user_one'), 'role', 'authenticated')::text,
  true
);

select set_config('test.vault_request_always', (
  select r.request_token
  from public.suly_vault_request_permission('openai_api_key', 'openai.chat', 'keep using it', 15) r
), true);

do $allow_always$
declare
  v_row record;
begin
  select * into v_row
  from public.suly_vault_answer_permission(current_setting('test.vault_request_always'), 'always');
  if v_row.scope is distinct from 'always' then
    raise exception 'allow always should create a standing grant, got %', coalesce(v_row.scope, 'nothing');
  end if;
  if v_row.expires_at is not null then
    raise exception 'allow always must not carry a link expiry';
  end if;
  -- One use was already spent by the allow-once grant, so the standing grant
  -- may not exceed what is left of the secret's ceiling.
  if v_row.uses_limit <> 2 then
    raise exception 'allow always should stop at the remaining ceiling of 2, got %', v_row.uses_limit;
  end if;
  perform set_config('test.vault_grant_always', v_row.grant_id::text, true);
end;
$allow_always$;

reset role;
set local role service_role;
select set_config('request.jwt.claims', jsonb_build_object('role', 'service_role')::text, true);

do $always_persists$
declare
  v_first text;
  v_second text;
begin
  v_first := public.suly_service_vault_use_secret(
    current_setting('test.vault_user_one')::uuid, 'openai_api_key', 'openai.chat'
  );
  v_second := public.suly_service_vault_use_secret(
    current_setting('test.vault_user_one')::uuid, 'openai_api_key', 'openai.chat'
  );
  if v_first is distinct from 'sk-regression-value-0001' or v_second is distinct from 'sk-regression-value-0001' then
    raise exception 'allow always did not survive repeated use';
  end if;
end;
$always_persists$;

do $ceiling_stops_it$
begin
  -- Three uses of a three-use secret: the next one must refuse, and must refuse
  -- with the ceiling, not fall through to a fresh permission prompt.
  begin
    perform public.suly_service_vault_use_secret(
      current_setting('test.vault_user_one')::uuid, 'openai_api_key', 'openai.chat'
    );
    raise exception 'a secret was used past its ceiling';
  exception
    when insufficient_privilege then
      if sqlerrm not like '%vault_usage_ceiling_reached%' then
        raise exception 'the ceiling refusal came from the wrong check: %', sqlerrm;
      end if;
  end;
end;
$ceiling_stops_it$;

-- ---------------------------------------------------------------------------
-- Proof 5: revoking a standing grant stops it immediately.
-- ---------------------------------------------------------------------------
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  jsonb_build_object('sub', current_setting('test.vault_user_one'), 'role', 'authenticated')::text,
  true
);

select set_config('test.vault_token_github', (
  select l.link_token
  from public.suly_vault_issue_link('github_pat', 'GitHub token', array['github.repo.read'], null, 10, 15) l
), true);
select public.suly_vault_redeem(current_setting('test.vault_token_github'), 'ghp-regression-value');

select set_config('test.vault_request_github', (
  select r.request_token
  from public.suly_vault_request_permission('github_pat', 'github.repo.read', 'list repos', 15) r
), true);

do $allow_github$
declare
  v_grant uuid;
begin
  select g.grant_id into v_grant
  from public.suly_vault_answer_permission(current_setting('test.vault_request_github'), 'always') g;
  perform set_config('test.vault_grant_github', v_grant::text, true);
end;
$allow_github$;

reset role;
set local role service_role;
select set_config('request.jwt.claims', jsonb_build_object('role', 'service_role')::text, true);

do $github_use_ok$
declare
  v_value text;
begin
  v_value := public.suly_service_vault_use_secret(
    current_setting('test.vault_user_one')::uuid, 'github_pat', 'github.repo.read'
  );
  if v_value is distinct from 'ghp-regression-value' then
    raise exception 'the standing grant did not return the stored value';
  end if;
end;
$github_use_ok$;

reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  jsonb_build_object('sub', current_setting('test.vault_user_one'), 'role', 'authenticated')::text,
  true
);

do $revoke$
begin
  if public.suly_vault_revoke_grant(current_setting('test.vault_grant_github')::uuid) is not true then
    raise exception 'the owner could not revoke an active grant';
  end if;
end;
$revoke$;

reset role;
set local role service_role;
select set_config('request.jwt.claims', jsonb_build_object('role', 'service_role')::text, true);

do $revoked_stops_use$
begin
  begin
    perform public.suly_service_vault_use_secret(
      current_setting('test.vault_user_one')::uuid, 'github_pat', 'github.repo.read'
    );
    raise exception 'a revoked grant still worked';
  exception
    when insufficient_privilege then null;
  end;
end;
$revoked_stops_use$;

-- ---------------------------------------------------------------------------
-- Proof 6: a second user cannot reach the first user's vault, by any route.
-- ---------------------------------------------------------------------------
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  jsonb_build_object('sub', current_setting('test.vault_user_two'), 'role', 'authenticated')::text,
  true
);

do $second_user_isolated$
declare
  v_count integer;
  v_deleted boolean;
begin
  select count(*) into v_count from public.suly_vault_list_self();
  if v_count <> 0 then
    raise exception 'a second user saw % entries in another user''s vault', v_count;
  end if;

  select count(*) into v_count from public.suly_vault_list_grants_self();
  if v_count <> 0 then
    raise exception 'a second user saw % grants belonging to another user', v_count;
  end if;

  select count(*) into v_count from public.suly_vault_list_permission_requests_self();
  if v_count <> 0 then
    raise exception 'a second user saw another user''s permission requests';
  end if;

  select public.suly_vault_delete_self('openai_api_key') into v_deleted;
  if v_deleted then
    raise exception 'a second user deleted another user''s secret';
  end if;

  if public.suly_vault_revoke_grant(current_setting('test.vault_grant_always')::uuid) then
    raise exception 'a second user revoked another user''s grant';
  end if;

  -- The first user's live tokens, replayed from the second session.
  begin
    perform public.suly_vault_redeem(current_setting('test.vault_token_fresh'), 'xoxb-hijacked-value');
    raise exception 'a second user redeemed another user''s capture link';
  exception
    when sqlstate '22023' then null;
  end;

  begin
    perform public.suly_vault_answer_permission(current_setting('test.vault_request_always'), 'always');
    raise exception 'a second user answered another user''s permission request';
  exception
    when sqlstate '22023' then null;
  end;

  select count(*) into v_count
  from public.suly_vault_preview_link(current_setting('test.vault_token_fresh'));
  if v_count <> 0 then
    raise exception 'a second user previewed another user''s capture link';
  end if;

  select count(*) into v_count
  from public.suly_vault_preview_permission(current_setting('test.vault_request_always'));
  if v_count <> 0 then
    raise exception 'a second user previewed another user''s permission request';
  end if;
end;
$second_user_isolated$;

do $second_user_cannot_select$
begin
  begin
    perform 1 from public.user_vault_entries limit 1;
    raise exception 'authenticated read the vault metadata table directly';
  exception
    when insufficient_privilege then null;
  end;
end;
$second_user_cannot_select$;

-- The service role is scoped to the user it was asked about.
reset role;
set local role service_role;
select set_config('request.jwt.claims', jsonb_build_object('role', 'service_role')::text, true);

do $service_scope$
declare
  v_other integer;
  v_owner integer;
begin
  select count(*) into v_other from public.suly_service_vault_list(current_setting('test.vault_user_two')::uuid);
  select count(*) into v_owner from public.suly_service_vault_list(current_setting('test.vault_user_one')::uuid);
  if v_other <> 0 then
    raise exception 'the service listing leaked % entries across users', v_other;
  end if;
  if v_owner < 1 then
    raise exception 'the service listing lost the owner''s entries';
  end if;

  begin
    perform public.suly_service_vault_use_secret(
      current_setting('test.vault_user_two')::uuid, 'openai_api_key', 'openai.chat'
    );
    raise exception 'one user''s secret was read under another user''s id';
  exception
    when no_data_found then null;
  end;
end;
$service_scope$;

-- ---------------------------------------------------------------------------
-- Proof 7: the audit view carries counts and actions, never values.
-- ---------------------------------------------------------------------------
do $audit_view$
declare
  v_row record;
  v_found integer := 0;
begin
  for v_row in
    select * from public.suly_service_vault_list_grants(current_setting('test.vault_user_one')::uuid)
  loop
    v_found := v_found + 1;
    if v_row.uses_count is null or v_row.uses_limit is null or v_row.action_key is null then
      raise exception 'an audit row is missing its action or its counts';
    end if;
    if v_row.effective_status not in ('active', 'consumed', 'revoked', 'expired') then
      raise exception 'unexpected audit status %', v_row.effective_status;
    end if;
  end loop;

  if v_found < 3 then
    raise exception 'the audit trail lost grants: found %', v_found;
  end if;

  -- The revoked grant stays in the record, and says so.
  select * into v_row
  from public.suly_service_vault_list_grants(current_setting('test.vault_user_one')::uuid) g
  where g.grant_id = current_setting('test.vault_grant_github')::uuid;
  if v_row.effective_status is distinct from 'revoked' or v_row.revoked_at is null then
    raise exception 'the audit trail lost the revocation';
  end if;
end;
$audit_view$;

-- ---------------------------------------------------------------------------
-- Proof 8: the owner can remove a secret, and the vault row goes with it.
-- ---------------------------------------------------------------------------
reset role;
select set_config('test.vault_owner_secret_id', (
  select e.vault_secret_id::text
  from public.user_vault_entries e
  where e.user_id = current_setting('test.vault_user_one')::uuid
    and e.slot_key = 'openai_api_key'
), true);

set local role authenticated;
select set_config(
  'request.jwt.claims',
  jsonb_build_object('sub', current_setting('test.vault_user_one'), 'role', 'authenticated')::text,
  true
);

do $delete_owned$
begin
  if public.suly_vault_delete_self('openai_api_key') is not true then
    raise exception 'the owner could not delete an owned secret';
  end if;
  if exists (select 1 from public.suly_vault_list_self() where slot_key = 'openai_api_key') then
    raise exception 'a deleted entry is still listed for its owner';
  end if;
end;
$delete_owned$;

reset role;

do $value_row_gone$
declare
  v_left integer;
begin
  select count(*) into v_left
  from vault.secrets s
  where s.id = current_setting('test.vault_owner_secret_id')::uuid;
  if v_left <> 0 then
    raise exception 'deleting an entry left its value behind in the vault';
  end if;
end;
$value_row_gone$;

rollback;

select 'PASS: user secret vault is write-only, single-use, per-user, permission-gated and ceilinged' as result;
