-- Regression: a lane can read one secret by name and cannot read the vault in bulk.
--
-- The incident this answers: a lane needed one key and ran a select over the whole secrets table,
-- printing every value into its own trace. The fix is a capability, not a policy: the lane role holds
-- no privilege on vault.secrets at all, and the one legitimate read goes through a function that takes
-- an exact name.
--
-- Three claims, and the test only passes when all three hold:
--   1. a bulk read as the lane is refused;
--   2. a single read by exact name still works, so the legitimate path is not broken;
--   3. the value never leaves the function - it is returned to the caller and nowhere else: this test
--      asserts on its length and never prints it, and the function returns text and no row.
--
-- Run against a database with at least one secret. One transaction, rolled back.

begin;

do $lane$
declare
  v_bulk_refused boolean := false;
  v_value text;
  v_name text;
  v_len integer;
begin
  select s.name into v_name from vault.secrets s order by s.name limit 1;
  if v_name is null then
    raise exception 'no secret in the vault to test against';
  end if;

  execute 'set local role suly_lane';

  begin
    execute 'select count(*) from vault.secrets';
    v_bulk_refused := false;
  exception when insufficient_privilege then
    v_bulk_refused := true;
  end;
  if not v_bulk_refused then
    execute 'reset role';
    raise exception 'the lane read the whole vault in one query';
  end if;

  begin
    execute format('select public.suly_lane_vault_secret(%L)', v_name) into v_value;
  exception when others then
    execute 'reset role';
    raise exception 'the lane could not read one secret by name, which breaks the legitimate path: %', sqlerrm;
  end;
  v_len := length(coalesce(v_value, ''));
  v_value := null;

  -- A name that does not exist and an empty name are refusals, not empty strings.
  begin
    execute 'select public.suly_lane_vault_secret(''no-such-secret-at-all'')' into v_value;
    execute 'reset role';
    raise exception 'a missing name returned a value instead of refusing';
  exception when sqlstate 'P0002' then
    null;
  end;
  begin
    execute 'select public.suly_lane_vault_secret('''')' into v_value;
    execute 'reset role';
    raise exception 'an empty name returned a value instead of refusing';
  exception when sqlstate '22023' then
    null;
  end;

  execute 'reset role';

  if v_len = 0 then
    raise exception 'the single read came back empty for a secret that exists';
  end if;
  if has_table_privilege('suly_lane', 'vault.secrets', 'select') then
    raise exception 'suly_lane holds SELECT on vault.secrets';
  end if;
  if has_function_privilege('authenticated', 'public.suly_lane_vault_secret(text)', 'execute')
     or has_function_privilege('anon', 'public.suly_lane_vault_secret(text)', 'execute') then
    raise exception 'a client role can call the lane secret reader';
  end if;
end;
$lane$;

rollback;
