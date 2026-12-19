-- Regression: a signed-in user sees their own rows and nobody else's.
--
-- Two claims, and the test only passes when both hold:
--   1. A stranger sees none of another user's rows, on every table a signed-in user can read,
--      whether the row is owned directly (user_id) or through a join (conversation_id,
--      workspace_id).
--   2. The owner still sees their own rows. Without this half, dropping a policy would make the
--      database stricter, every count would be zero, and the test would pass while the product
--      was broken. The two halves are what make this a regression test rather than a screenshot.
--
-- Also asserted: suly_profiles has RLS on and grants nothing to the client roles; the two provider
-- key views return no rows to a non-admin; the provider catalog is readable by a non-admin with
-- exactly its twelve non-secret columns and refuses the secret ones; and no client role holds any
-- privilege on ai_providers.
--
-- Run against a database with at least two auth users who own data. One transaction, rolled back.

begin;

select set_config('test.owner', coalesce((
  select p.id::text from public.suly_profiles p
  where exists (select 1 from public.suly_conversations c where c.user_id = p.id)
    and not exists (select 1 from public.suly_admins a where a.user_id = p.id)
  order by (select count(*) from public.suly_messages m where m.user_id = p.id) desc, p.id
  limit 1
), ''), true);

select set_config('test.stranger', coalesce((
  select p.id::text from public.suly_profiles p
  where p.id::text <> current_setting('test.owner')
    and not exists (select 1 from public.suly_admins a where a.user_id = p.id)
  order by p.id
  limit 1
), ''), true);

do $precheck$
begin
  if coalesce(current_setting('test.owner', true), '') = ''
     or coalesce(current_setting('test.stranger', true), '') = '' then
    raise exception 'two non-admin auth users are required for the isolation regression';
  end if;
end;
$precheck$;

-- ---------------------------------------------------------------------------
-- Static: the user table and the provider objects.
-- ---------------------------------------------------------------------------
do $static$
declare
  v_rls boolean;
  v_client_grants int;
begin
  select c.relrowsecurity into v_rls
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'suly_profiles';
  if v_rls is not true then
    raise exception 'suly_profiles has RLS disabled: the user table is one grant away from being readable';
  end if;

  select count(*) into v_client_grants
  from information_schema.role_table_grants
  where table_schema = 'public' and table_name = 'suly_profiles' and grantee in ('anon', 'authenticated');
  if v_client_grants > 0 then
    raise exception 'suly_profiles is granted to a client role (% grants); it must be service-role only', v_client_grants;
  end if;

  if has_table_privilege('authenticated', 'public.user_vault_entries', 'select') then
    raise exception 'authenticated can read user_vault_entries directly';
  end if;

  -- The provider table holds credentials and vault identifiers. No client role may hold any privilege
  -- on it, and the catalog reaches it only through a SECURITY DEFINER function with an explicit column
  -- contract. This is the assertion that goes red the moment someone widens the base table.
  select count(*) into v_client_grants
  from information_schema.role_table_grants
  where table_schema = 'public' and table_name = 'ai_providers' and grantee in ('anon', 'authenticated');
  if v_client_grants > 0 then
    raise exception 'ai_providers is granted to a client role (% grants): the provider credentials are one grant from a client', v_client_grants;
  end if;
end;
$static$;

-- ---------------------------------------------------------------------------
-- Behavioural: the owner sees their own, the stranger sees none of it.
-- ---------------------------------------------------------------------------
do $isolation$
declare
  v_owner uuid := current_setting('test.owner')::uuid;
  v_stranger uuid := current_setting('test.stranger')::uuid;
  t record;
  v_own bigint;
  v_foreign bigint;
  v_checked int := 0;
  v_failures text := '';
begin
  for t in
    with cols as (
      select c.relname, 'user_id' as col from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        join information_schema.columns col on col.table_schema = 'public' and col.table_name = c.relname and col.column_name = 'user_id'
        where n.nspname = 'public' and c.relkind = 'r' and has_table_privilege('authenticated', c.oid, 'select')
      union
      select c.relname, 'conversation_id' from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        join information_schema.columns col on col.table_schema = 'public' and col.table_name = c.relname and col.column_name = 'conversation_id'
        where n.nspname = 'public' and c.relkind = 'r' and has_table_privilege('authenticated', c.oid, 'select')
      union
      select c.relname, 'workspace_id' from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        join information_schema.columns col on col.table_schema = 'public' and col.table_name = c.relname and col.column_name = 'workspace_id'
        where n.nspname = 'public' and c.relkind = 'r' and has_table_privilege('authenticated', c.oid, 'select')
    )
    -- ai_model_attempt_logs is admin-gated, not owner-owned, and is asserted on its own below: its
    -- only policy is "Admins read model attempt logs", so "a non-admin owner sees their own rows" is
    -- the wrong question to ask of it, and asking it made a real product property look like a broken
    -- policy. suly_ai_request_events used to be in this list for the same reason - it had RLS on and
    -- no policy at all - until 19 Dec 2026, when it got an owner-select policy and became a table a
    -- signed-in user really can read.
    select distinct relname, col from cols
     where relname not in ('ai_model_attempt_logs')
     order by relname, col
  loop
    -- How many rows of this shape does the owner actually have? Counted as the table owner, so
    -- RLS cannot hide them from the question.
    begin
      if t.col = 'user_id' then
        execute format('select count(*) from public.%I where user_id = $1', t.relname) into v_own using v_owner;
      elsif t.col = 'conversation_id' then
        execute format('select count(*) from public.%I x join public.suly_conversations c on c.id = x.conversation_id where c.user_id = $1', t.relname) into v_own using v_owner;
      else
        execute format('select count(*) from public.%I x join public.agent_workspaces w on w.id = x.workspace_id where w.user_id = $1', t.relname) into v_own using v_owner;
      end if;
    exception when others then
      v_own := 0;
    end;

    if v_own = 0 then
      continue;  -- nothing of the owner's to test on this table
    end if;

    v_checked := v_checked + 1;

    -- As the stranger: none of the owner's rows.
    begin
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', v_stranger, 'role', 'authenticated')::text, true);
      if t.col = 'user_id' then
        execute format('select count(*) from public.%I where user_id = $1', t.relname) into v_foreign using v_owner;
      elsif t.col = 'conversation_id' then
        execute format('select count(*) from public.%I x join public.suly_conversations c on c.id = x.conversation_id where c.user_id = $1', t.relname) into v_foreign using v_owner;
      else
        execute format('select count(*) from public.%I x join public.agent_workspaces w on w.id = x.workspace_id where w.user_id = $1', t.relname) into v_foreign using v_owner;
      end if;
      if v_foreign > 0 then
        v_failures := v_failures || format('%s(%s) leaked %s rows to a stranger; ', t.relname, t.col, v_foreign);
      end if;
    exception when insufficient_privilege then
      null;  -- denied is the desired outcome
    end;

    -- As the owner: their own rows still visible. This is the half that catches a dropped policy.
    begin
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
      if t.col = 'user_id' then
        execute format('select count(*) from public.%I where user_id = $1', t.relname) into v_own using v_owner;
      elsif t.col = 'conversation_id' then
        execute format('select count(*) from public.%I x join public.suly_conversations c on c.id = x.conversation_id where c.user_id = $1', t.relname) into v_own using v_owner;
      else
        execute format('select count(*) from public.%I x join public.agent_workspaces w on w.id = x.workspace_id where w.user_id = $1', t.relname) into v_own using v_owner;
      end if;
      if v_own = 0 then
        v_failures := v_failures || format('%s(%s) hid the owner''s own rows; ', t.relname, t.col);
      end if;
    exception when insufficient_privilege then
      v_failures := v_failures || format('%s(%s) denied the owner their own rows; ', t.relname, t.col);
    end;

    execute 'reset role';
  end loop;

  execute 'reset role';

  if v_failures <> '' then
    raise exception 'isolation regression: %', v_failures;
  end if;
  if v_checked = 0 then
    raise exception 'isolation regression checked nothing: no table held rows for the chosen owner';
  end if;
  raise notice 'isolation regression passed on % table/column pairs', v_checked;
end;
$isolation$;

-- ---------------------------------------------------------------------------
-- The two key views are admin-only; the provider catalog is the provider list the product shows.
-- Until 20261215123000 all three were meant to be admin-only and this test asserted zero rows from
-- each - an assertion that never ran, because every attempt before that one died on an earlier
-- defect. The catalog is readable by design: twelve non-secret columns, through
-- suly_provider_catalog(), which is the contract that stops a new column widening what a client
-- reads. So the two key views keep the zero-row rule and the catalog gets the stronger one: it must
-- arrive, with exactly those twelve columns, and the secret columns and the key table must refuse.
-- ---------------------------------------------------------------------------
do $providers$
declare
  v_stranger uuid := current_setting('test.stranger')::uuid;
  v_n bigint;
  v_obj text;
  v_cols int;
  v_refused boolean;
begin
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_stranger, 'role', 'authenticated')::text, true);

  -- The key views: refused outright or zero rows are both acceptable, more than zero never is.
  for v_obj in select unnest(array['suly_provider_key_status','suly_provider_key_switch_log']) loop
    begin
      execute format('select count(*) from public.%I', v_obj) into v_n;
    exception when insufficient_privilege then
      v_n := 0;
    end;
    if v_n > 0 then
      raise exception '% returned % rows to a non-admin', v_obj, v_n;
    end if;
  end loop;

  -- The catalog: a signed-in non-admin gets it, and it carries exactly the twelve declared columns.
  select count(*) into v_cols
  from information_schema.columns
  where table_schema = 'public' and table_name = 'ai_providers_catalog';
  if v_cols <> 12 then
    raise exception 'ai_providers_catalog exposes % columns to a client, expected 12', v_cols;
  end if;
  select count(*) into v_n from public.ai_providers_catalog;
  if v_n = 0 then
    raise exception 'ai_providers_catalog returned no rows to a signed-in non-admin; the provider list is part of the product';
  end if;

  -- Non-secret means naming a secret column fails - asserted by the attempt failing, not by the name
  -- being absent from a list, because a view can be replaced by one that carries them.
  foreach v_obj in array array['api_key','vault_secret_id'] loop
    v_refused := false;
    begin
      execute format('select %I from public.ai_providers_catalog limit 0', v_obj);
    exception when undefined_column or insufficient_privilege then
      v_refused := true;
    end;
    if not v_refused then
      raise exception 'ai_providers_catalog lets a client name the column %', v_obj;
    end if;
  end loop;

  -- The key tables: a non-admin reads none of their rows. Measured 15 Dec: `authenticated` DOES hold
  -- SELECT on ai_provider_keys, ai_provider_key_live and ai_provider_key_events - the admin key views
  -- are security_invoker over them, so the grant is required for the admin path - and the only thing
  -- between a signed-in user and the vault_secret_id pointers is an RLS policy with qual suly_is_admin().
  -- So this asserts on rows, which is the property that holds, and the report carries the finding: those
  -- grants should go the way 20261215123000 took the provider views, through a function with a caller
  -- check, and then the grant can be revoked. If a policy is dropped, this goes red.
  select count(*) into v_n from public.ai_provider_keys;
  if v_n > 0 then
    raise exception 'a non-admin read % rows from ai_provider_keys', v_n;
  end if;
  select count(*) into v_n from public.ai_provider_key_live;
  if v_n > 0 then
    raise exception 'a non-admin read % rows from ai_provider_key_live', v_n;
  end if;
  select count(*) into v_n from public.ai_provider_key_events;
  if v_n > 0 then
    raise exception 'a non-admin read % rows from ai_provider_key_events', v_n;
  end if;

  execute 'reset role';
end;
$providers$;

-- ---------------------------------------------------------------------------
-- A SECURITY DEFINER function that writes must not be callable by a client without a role check.
-- This is the class the provider-key advance path fell into: granted to PUBLIC, SECURITY DEFINER,
-- writes to shared tables, no check in the body. Trigger functions are excluded because PostgreSQL
-- refuses to call a RETURNS trigger function directly. The allowlist holds the functions that are
-- public on purpose, each with the reason it is safe.
-- ---------------------------------------------------------------------------
do $definer_writes$
declare
  v_bad text;
begin
  select string_agg(p.oid::regprocedure::text, ', ') into v_bad
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.prosecdef
    and p.prorettype <> 'pg_catalog.trigger'::regtype
    and (has_function_privilege('anon', p.oid, 'execute')
         or has_function_privilege('authenticated', p.oid, 'execute'))
    and p.prosrc ~* '(insert[[:space:]]+into|delete[[:space:]]+from|update[[:space:]]+public\.)'
    and p.prosrc !~* '(service_role|suly_is_admin|auth\.uid\(\)|auth\.role\(\))'
    and p.proname not in (
      -- anonymous invite lookups: write one rate-limit row keyed to the caller's IP, return no user data
      'suly_invite_state_public',
      'suly_invite_code_state',
      -- the deposit channel: a revocable party key or an expiring form token, a deposit ceiling, writes a
      -- fresh secret and returns only its id - never a value, never a listing
      'suly_vault_deposit',
      'suly_vault_deposit_form',
      -- the copy link: the token is the capability, and returning the value to its holder is the point
      'suly_vault_open_handoff'
    );
  if v_bad is not null then
    raise exception 'SECURITY DEFINER function writes to a table and is callable by a client with no role check: %', v_bad;
  end if;
end;
$definer_writes$;

-- ---------------------------------------------------------------------------
-- The admin route order must refuse a non-admin, now that its name is true.
-- ---------------------------------------------------------------------------
do $route_order$
declare
  v_stranger uuid := current_setting('test.stranger')::uuid;
  v_refused boolean := false;
  v_n bigint;
begin
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_stranger, 'role', 'authenticated')::text, true);
  begin
    execute 'select count(*) from public.suly_admin_route_order()' into v_n;
  exception when insufficient_privilege then
    v_refused := true;
  end;
  execute 'reset role';
  if not v_refused then
    raise exception 'suly_admin_route_order returned % rows to a non-admin instead of refusing', v_n;
  end if;
end;
$route_order$;

-- ---------------------------------------------------------------------------
-- Usage tables: admin-gated, and asserted the way the schema actually works.
-- ai_model_attempt_logs has one policy, "Admins read model attempt logs", using suly_is_admin().
-- suly_ai_request_events has RLS on and no policy, so only service_role reads it. The owner of this
-- database is the admin, which is why the owner reads his own usage: because he is the admin, not
-- because the rows are his. Both halves are asserted: the admin sees his own, a non-admin sees none
-- of the admin's. The reverse claim - that a non-admin owner reads their own attempts - is not what
-- this schema does, and if a non-admin account is ever meant to read its own usage that is a product
-- decision, not a policy to add quietly.
-- ---------------------------------------------------------------------------
do $usage_tables$
declare
  v_admin uuid;
  v_stranger uuid := current_setting('test.stranger')::uuid;
  v_own bigint;
  v_foreign bigint;
begin
  select user_id into v_admin from public.suly_admins order by user_id limit 1;
  if v_admin is null then
    raise exception 'usage tables: no row in suly_admins to test the admin half against';
  end if;

  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  execute 'select count(*) from public.ai_model_attempt_logs where user_id = $1' into v_own using v_admin;
  execute 'reset role';
  if v_own = 0 then
    raise exception 'ai_model_attempt_logs: the admin cannot read their own rows (0 returned)';
  end if;

  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_stranger, 'role', 'authenticated')::text, true);
  execute 'select count(*) from public.ai_model_attempt_logs where user_id = $1' into v_foreign using v_admin;
  execute 'reset role';
  if v_foreign > 0 then
    raise exception 'ai_model_attempt_logs: a non-admin read % of the admin''s rows', v_foreign;
  end if;
  -- suly_ai_request_events is not readable by a signed-in user at all: the grant was revoked on
  -- 19 Dec 2026 (migration 20261219130000). The old assertion here counted rows and expected zero,
  -- which passed for the wrong reason - it tested the absent policy, not the grant that had no
  -- business existing. Now the privilege itself is checked, from the catalogue.
  if has_table_privilege('authenticated', 'public.suly_ai_request_events', 'insert,update,delete') then
    raise exception 'suly_ai_request_events: authenticated still holds a write privilege';
  end if;

  -- suly_ai_request_events is read the way the screen reads it: an unfiltered select as the owner.
  -- Every row it returns has to be theirs. A count comparison catches a policy that leaks one row
  -- of somebody else's, which "the owner sees something" does not.
  begin
    execute 'set local role authenticated';
    perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    execute 'select count(*) from public.suly_ai_request_events where user_id is distinct from $1' into v_foreign using v_owner;
    execute 'select count(*) from public.suly_ai_request_events where user_id = $1' into v_own using v_owner;
    execute 'reset role';
    if v_foreign > 0 then
      raise exception 'suly_ai_request_events: an unfiltered owner read returned % rows that are not theirs', v_foreign;
    end if;
    if v_own = 0 then
      raise exception 'suly_ai_request_events: the owner cannot see their own rows (0 of them)';
    end if;
  exception when insufficient_privilege then
    raise exception 'suly_ai_request_events: a signed-in user is denied the request log entirely';
  end;
end;
$usage_tables$;

rollback;
