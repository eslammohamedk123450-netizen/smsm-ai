-- The vault watch: does it fire on the reads that matter and stay quiet on the ones that do not?
--
-- The rule is the whole design. A watch that alerts on the legitimate by-name read gets muted within
-- a day, and a muted watch is worse than none: it looks like a control. So the test pins both
-- directions - the shapes that must fire, and the shapes that must not - using the real statements
-- measured on this project (52 calls of `where name = $1` returning one row each, 531 calls of the
-- `net.http_post`-with-a-secret pattern returning one row each, 12 calls of `select name from
-- vault.secrets order by name` returning 932 rows).
--
-- Run against a database that has 20261219120000_vault_read_watch.sql applied. One transaction,
-- rolled back.

begin;

do $test$
declare
  v text;
  r record;
begin
  if to_regclass('public.vault_read_state') is null then
    raise exception 'vault_read_state is missing: the watch migration is not applied';
  end if;
  if to_regclass('public.vault_read_alerts') is null then
    raise exception 'vault_read_alerts is missing: the watch migration is not applied';
  end if;
  if not exists (select 1 from cron.job where jobname = 'suly-vault-read-watch' and active) then
    raise exception 'the hourly job is missing or inactive';
  end if;

  -- Legitimate reads: one row per call, by exact name or id. These must never alert.
  v := public.suly_vault_read_rule('postgres', 52, 52,
        'select decrypted_secret from vault.decrypted_secrets where name = $1');
  if v is not null then raise exception 'a by-name read alerted as %', v; end if;

  v := public.suly_vault_read_rule('postgres', 12, 12,
        'select decrypted_secret as k from vault.decrypted_secrets where id = $1');
  if v is not null then raise exception 'a by-id read alerted as %', v; end if;

  -- The use-inside-a-query pattern: it touches the vault and returns nothing to the caller.
  v := public.suly_vault_read_rule('postgres', 531, 531,
        'select net.http_post( url := $1, headers := jsonb_build_object( $2,$3, $4,(select decrypted_secret from vault.decrypted_secrets where name = $5)))');
  if v is not null then raise exception 'the use-inside-a-query pattern alerted as %', v; end if;

  -- Bulk: 932 rows over 12 calls is 77 per call.
  v := public.suly_vault_read_rule('postgres', 12, 932, 'select name from vault.secrets order by name');
  if v is distinct from 'bulk_rows' then raise exception 'a bulk read returned % instead of bulk_rows', coalesce(v, 'null'); end if;

  -- Pattern reads: names matched by pattern rather than equality, values included.
  v := public.suly_vault_read_rule('postgres', 3, 9,
        'select name, decrypted_secret from vault.decrypted_secrets where name ilike $1');
  if v is distinct from 'pattern_read' then raise exception 'a pattern read returned % instead of pattern_read', coalesce(v, 'null'); end if;

  v := public.suly_vault_read_rule('postgres', 5, 351, 'select name from vault.decrypted_secrets order by name');
  if v is distinct from 'bulk_rows' then raise exception 'a full listing returned % instead of bulk_rows', coalesce(v, 'null'); end if;

  -- A role that has no business reading the vault at all, even one row.
  v := public.suly_vault_read_rule('anon', 1, 1,
        'select decrypted_secret from vault.decrypted_secrets where name = $1');
  if v is distinct from 'unexpected_role' then raise exception 'an anon read returned % instead of unexpected_role', coalesce(v, 'null'); end if;

  v := public.suly_vault_read_rule('suly_lane', 1, 1,
        'select decrypted_secret from vault.decrypted_secrets where name = $1');
  if v is distinct from 'unexpected_role' then raise exception 'a lane read returned % instead of unexpected_role', coalesce(v, 'null'); end if;

  -- service_role is the expected role: it is the one that holds the grant today.
  v := public.suly_vault_read_rule('service_role', 1, 1,
        'select decrypted_secret from vault.decrypted_secrets where name = $1');
  if v is not null then raise exception 'service_role by-name read alerted as %', v; end if;

  -- No activity, no alert.
  v := public.suly_vault_read_rule('postgres', 0, 0, 'select name from vault.secrets order by name');
  if v is not null then raise exception 'a zero-delta statement alerted as %', v; end if;

  -- The grants, asked of the database and not of the migration file. Measured 19 Dec: the file's
  -- revoke named public, anon and authenticated only, service_role kept all seven privileges on both
  -- tables because pg_default_acl for schema public grants them to every new table, and the file said
  -- the tables were closed. A test that reads the file cannot catch that; this one reads the catalog.
  for r in select unnest(array['anon', 'authenticated', 'service_role']) as role_name loop
    if exists (
      select 1 from information_schema.role_table_grants g
       where g.table_schema = 'public'
         and g.table_name in ('vault_read_state', 'vault_read_alerts')
         and g.grantee = r.role_name
    ) then
      raise exception 'the vault watch tables are still granted to %', r.role_name;
    end if;
  end loop;

  raise notice 'vault watch rule: all cases pass';
end;
$test$;

rollback;
