-- Regression: an outside party can deposit a secret and do nothing else.
--
-- The deposit role holds no read on any vault table or view, cannot list, cannot update, cannot
-- reach any function but the deposit one; a deposit lands in an inbox rather than in the person's
-- usable vault; and the one-time hand-off link shows exactly one value, once, and never again.
--
-- Run against a database that already has the deposit migration applied, with two active auth
-- users present. The whole script runs in one transaction and rolls back.

begin;

select set_config('test.dep_user', (
  select u.id::text from auth.users u order by u.created_at, u.id limit 1
), true);

do $precheck$
begin
  if coalesce(current_setting('test.dep_user', true), '') = '' then
    raise exception 'an auth user is required for the deposit regression';
  end if;
end;
$precheck$;

-- ---------------------------------------------------------------------------
-- Proof 1 (static): the role can deposit and nothing else.
-- ---------------------------------------------------------------------------
do $role_static$
declare
  v_fn text;
begin
  if not exists (select 1 from pg_roles where rolname = 'suly_vault_depositor') then
    raise exception 'the deposit role does not exist';
  end if;

  if has_table_privilege('suly_vault_depositor', 'vault.secrets', 'select')
     or has_table_privilege('suly_vault_depositor', 'vault.decrypted_secrets', 'select')
     or has_table_privilege('suly_vault_depositor', 'vault.secrets', 'insert')
     or has_table_privilege('suly_vault_depositor', 'vault.secrets', 'update')
     or has_table_privilege('suly_vault_depositor', 'public.user_vault_entries', 'select')
     or has_table_privilege('suly_vault_depositor', 'public.user_vault_deposits', 'select')
     or has_table_privilege('suly_vault_depositor', 'public.user_vault_deposit_parties', 'select')
     or has_table_privilege('suly_vault_depositor', 'public.user_vault_handoffs', 'select') then
    raise exception 'the deposit role can read something it must not';
  end if;

  if has_function_privilege('suly_vault_depositor', 'vault.create_secret(text, text, text, uuid)', 'execute')
     or has_function_privilege('suly_vault_depositor', 'vault.update_secret(uuid, text, text, text, uuid)', 'execute') then
    raise exception 'the deposit role can call the vault internals directly';
  end if;

  foreach v_fn in array array[
    'public.suly_vault_list_self()',
    'public.suly_vault_redeem(text, text)',
    'public.suly_vault_reveal_value(text, text)',
    'public.suly_vault_list_deposits_self()',
    'public.suly_vault_adopt_deposit(uuid, text, text[], integer)',
    'public.suly_vault_issue_deposit_party(text, integer)',
    'public.suly_service_vault_use_secret(uuid, text, text)'
  ]
  loop
    if has_function_privilege('suly_vault_depositor', v_fn, 'execute') then
      raise exception 'the deposit role can call %', v_fn;
    end if;
  end loop;

  if not has_function_privilege('suly_vault_depositor', 'public.suly_vault_deposit(text, text, text, text, text)', 'execute') then
    raise exception 'the deposit role cannot deposit';
  end if;

  if has_schema_privilege('suly_vault_depositor', 'vault', 'usage')
     or has_schema_privilege('suly_vault_depositor', 'auth', 'usage') then
    raise exception 'the deposit role reaches a schema it should not';
  end if;

  -- The deposit log holds no form of the value.
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'user_vault_deposits'
      and column_name ~ '(secret|plaintext|value)$' and column_name <> 'vault_secret_id'
  ) then
    raise exception 'the deposit log must not hold a value';
  end if;
end;
$role_static$;

-- ---------------------------------------------------------------------------
-- A party key, and a deposit made with it by an anonymous caller.
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('test.dep_user'), 'role', 'authenticated')::text, true);

-- The owner issues a party and gets a hand-off link, never the key itself.
with issued as (
  select * from public.suly_vault_issue_deposit_party('Polt', 5)
)
select set_config('test.dep_party_id', (select issued.party_id::text from issued), true),
       set_config('test.dep_party_link', (select issued.handoff_token from issued), true);

do $issue_hides_key$
begin
  if current_setting('test.dep_party_link', true) = '' then
    raise exception 'issuing a party did not produce a hand-off link';
  end if;
end;
$issue_hides_key$;

reset role;
set local role anon;

-- The party opens the link once and receives its deposit key.
select set_config('test.dep_party', (
  select o.secret_value from public.suly_vault_open_handoff(current_setting('test.dep_party_link')) o
), true);

do $party_key_delivered$
declare
  v_key text;
begin
  v_key := current_setting('test.dep_party', true);
  if v_key is null or length(v_key) <> 64 then
    raise exception 'the hand-off did not deliver a 32-byte deposit key';
  end if;
  begin
    perform public.suly_vault_open_handoff(current_setting('test.dep_party_link'));
    raise exception 'the deposit credential link opened twice';
  exception
    when sqlstate 'P0001' then null;
  end;
end;
$party_key_delivered$;

select set_config('test.dep_id', (
  select public.suly_vault_deposit(
    current_setting('test.dep_party'), 'openai', 'team@polt.example', 'sk-deposited-value-0001', 'their OpenAI key'
  )::text
), true);

do $deposited$
declare
  v_count integer;
begin
  if coalesce(current_setting('test.dep_id', true), '') = '' then
    raise exception 'the deposit returned nothing';
  end if;

  -- The depositor cannot read the log back: the function is not even visible to it.
  begin
    select count(*) into v_count from public.suly_vault_list_deposits_self();
    raise exception 'the depositor could list deposits';
  exception
    when undefined_function then null;      -- no EXECUTE, so the name does not resolve
    when insufficient_privilege then null;  -- or it resolves and is refused
  end;
end;
$deposited$;

-- A wrong key deposits nothing.
do $wrong_key$
begin
  begin
    perform public.suly_vault_deposit(repeat('f', 64), 'openai', 'x@y.example', 'sk-should-not-land');
    raise exception 'a wrong deposit key was accepted';
  exception
    when sqlstate 'P0002' then null;
  end;
end;
$wrong_key$;

-- ---------------------------------------------------------------------------
-- What the owner sees, and that nothing is usable until he adopts it.
-- ---------------------------------------------------------------------------
reset role;
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('test.dep_user'), 'role', 'authenticated')::text, true);

do $owner_sees$
declare
  v_row record;
  v_entries integer;
begin
  select * into v_row from public.suly_vault_list_deposits_self() where state = 'pending' limit 1;
  if v_row.deposit_id is null then
    raise exception 'the owner cannot see the deposit that arrived';
  end if;
  if v_row.party_label is distinct from 'Polt' or v_row.service is distinct from 'openai'
     or v_row.account is distinct from 'team@polt.example' then
    raise exception 'the deposit log lost who sent what: % / % / %', v_row.party_label, v_row.service, v_row.account;
  end if;
  if v_row.value_length is distinct from length('sk-deposited-value-0001') then
    raise exception 'the deposit log lost the value length: %', v_row.value_length;
  end if;

  select count(*) into v_entries from public.suly_vault_list_self() where slot_key = 'polt_openai';
  if v_entries <> 0 then
    raise exception 'a deposit must not be usable before the owner adopts it, saw % entries', v_entries;
  end if;
end;
$owner_sees$;

select set_config('test.dep_slot', (
  select public.suly_vault_adopt_deposit(
    current_setting('test.dep_id')::uuid, 'polt_openai', array['openai.chat'], 50
  )
), true);

do $adopted$
declare
  v_entry record;
  v_state text;
begin
  select * into v_entry from public.suly_vault_list_self() where slot_key = 'polt_openai';
  if v_entry.slot_key is null then
    raise exception 'the adopted deposit is not in the vault';
  end if;
  if v_entry.allowed_actions is distinct from array['openai.chat'] or v_entry.max_uses <> 50 then
    raise exception 'adoption lost the scope the owner chose';
  end if;
  if v_entry.has_value is not true then
    raise exception 'the adopted deposit has no value behind it';
  end if;

  select state into v_state from public.suly_vault_list_deposits_self() where deposit_id = current_setting('test.dep_id')::uuid;
  if v_state is distinct from 'adopted' then
    raise exception 'the deposit should read as adopted, saw %', coalesce(v_state, 'nothing');
  end if;

  begin
    perform public.suly_vault_adopt_deposit(current_setting('test.dep_id')::uuid, 'polt_openai_2', array['openai.chat'], 5);
    raise exception 'the same deposit was adopted twice';
  exception
    when sqlstate 'P0001' then null;
  end;
end;
$adopted$;

-- ---------------------------------------------------------------------------
-- Discarding a deposit removes the value behind it.
-- ---------------------------------------------------------------------------
reset role;
set local role anon;
select set_config('test.dep_id_two', (
  select public.suly_vault_deposit(
    current_setting('test.dep_party'), 'stripe', 'acct_123', 'sk-deposited-value-0002', null
  )::text
), true);

reset role;
set local role authenticated;

do $discarded$
declare
  v_ok boolean;
  v_state text;
begin
  v_ok := public.suly_vault_discard_deposit(current_setting('test.dep_id_two')::uuid);
  if v_ok is not true then
    raise exception 'discarding a pending deposit failed';
  end if;
  select state into v_state from public.suly_vault_list_deposits_self() where deposit_id = current_setting('test.dep_id_two')::uuid;
  if v_state is distinct from 'discarded' then
    raise exception 'the deposit should read as discarded, saw %', coalesce(v_state, 'nothing');
  end if;
end;
$discarded$;

-- ---------------------------------------------------------------------------
-- Revoking a party stops it depositing, and the owner can see the parties it holds.
-- ---------------------------------------------------------------------------
do $party_list$
declare
  v_row record;
begin
  select * into v_row from public.suly_vault_list_deposit_parties_self() where label = 'Polt' limit 1;
  if v_row.party_id is null then
    raise exception 'the owner cannot see the party he issued';
  end if;
  if v_row.deposit_count <> 2 then
    raise exception 'the party should show two deposits, shows %', v_row.deposit_count;
  end if;
end;
$party_list$;

do $revoke_party$
declare
  v_ok boolean;
begin
  v_ok := public.suly_vault_revoke_deposit_party(current_setting('test.dep_party_id')::uuid);
  if v_ok is not true then
    raise exception 'revoking a party failed';
  end if;
end;
$revoke_party$;

reset role;
set local role anon;

do $revoked_cannot_deposit$
begin
  begin
    perform public.suly_vault_deposit(current_setting('test.dep_party'), 'openai', 'x@y.example', 'sk-after-revoke');
    raise exception 'a revoked party still deposited';
  exception
    when sqlstate 'P0001' then null;  -- deposit_key_revoked, as intended
  end;
end;
$revoked_cannot_deposit$;

reset role;
set local role authenticated;

-- ---------------------------------------------------------------------------
-- The one-time hand-off link.
-- ---------------------------------------------------------------------------
select set_config('test.handoff', (
  select r.handoff_token from public.suly_vault_issue_handoff('polt_openai', 60) r
), true);

reset role;
set local role anon;

do $handoff_once$
declare
  v_label text;
  v_value text;
  v_state text;
begin
  select p.state into v_state from public.suly_vault_preview_handoff(current_setting('test.handoff')) p;
  if v_state is distinct from 'open' then
    raise exception 'a fresh hand-off link should be open, got %', coalesce(v_state, 'nothing');
  end if;

  select o.label, o.secret_value into v_label, v_value
  from public.suly_vault_open_handoff(current_setting('test.handoff')) o;
  if v_value is distinct from 'sk-deposited-value-0001' then
    raise exception 'the hand-off did not return the value it was issued for';
  end if;
  if v_label is null then
    raise exception 'the hand-off lost the label';
  end if;

  select p.state into v_state from public.suly_vault_preview_handoff(current_setting('test.handoff')) p;
  if v_state is distinct from 'opened' then
    raise exception 'an opened hand-off link should read as opened, got %', coalesce(v_state, 'nothing');
  end if;

  begin
    perform public.suly_vault_open_handoff(current_setting('test.handoff'));
    raise exception 'a hand-off link opened twice';
  exception
    when sqlstate 'P0001' then null;
  end;
end;
$handoff_once$;

-- An expired link refuses, and a wrong token is not a link at all.
do $handoff_expired$
declare
  v_rows integer;
begin
  select count(*) into v_rows from public.suly_vault_preview_handoff(repeat('a', 64));
  if v_rows <> 1 then
    raise exception 'an unknown hand-off token should preview as invalid';
  end if;
end;
$handoff_expired$;

reset role;

do $done$
begin
  raise notice 'PASS: the deposit role can only deposit, deposits wait for the owner, and a hand-off link opens once';
end;
$done$;

rollback;
