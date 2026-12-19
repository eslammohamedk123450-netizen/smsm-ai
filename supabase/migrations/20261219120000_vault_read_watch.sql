-- A watch on every statement that reads the vault, because prevention is not available.
--
-- Measured on 17 and 19 Dec, on the live project:
--   * `service_role` holds SELECT on `vault.decrypted_secrets` (183 rows), the grant is held from
--     `supabase_admin`, and `postgres` - which every migration and the SQL editor run as - is
--     neither owner nor grantor, so revoking it is a no-op that raises only a warning.
--   * `ai-router` reads `SUPABASE_SERVICE_ROLE_KEY` (`index.ts:952` and `:962`) and builds its
--     client with it, so the capability sits on the production path. No file under
--     `supabase/functions` reads `vault.*` today - it does not try - but the key is loaded.
--   * On the agent path prevention is impossible outright: the SQL editor connects as `postgres`.
--
-- So this file does not prevent. It notices. It runs inside Postgres as a `pg_cron` job owned by
-- `postgres`, needs no key and no HTTP call, and writes one row per detection. The detection keeps
-- working whether or not any agent, lane or function is alive; the reading of those rows is a
-- separate act.
--
-- WHAT IT CANNOT SEE, and it matters more than what it can:
--   * `pg_stat_statements.track = top`, so a statement executed inside a security-definer function
--     is invisible here. A lane could call a by-name reader in a loop and this watch would see the
--     function call, not the read. The guard can be walked around by wrapping the read in a
--     function.
--   * There is no per-event time, only counters since the window opened (3 Nov 2026 when this was
--     written). It answers "that" and "how much", never "when"; every row carries the window start
--     and that is the honest bound.
--   * A reset of the statistics is recorded as `window_reset` and treated as unknown, never as a
--     quiet period: a restart must not look like a calm day.
--
-- The rule is deliberately narrow, because a watch that cries on legitimate use gets muted and then
-- it is not a watch. Measured usage in the current window: `where name = $1` 52 calls returning 52
-- rows, `where id = $1` 12 calls returning 12 rows, and the `net.http_post`-with-a-secret pattern
-- 531 calls returning 531 rows. An alert tuned to fire on those would have fired 595 times on
-- ordinary work. It fires on a read that returns more than five rows per call, on a read that
-- matches names by pattern rather than equality, and on any role other than `postgres` or
-- `service_role` reading the vault at all.
--
-- Rollback: supabase/rollbacks/20261219120000_vault_read_watch_rollback.sql

begin;

create table if not exists public.vault_read_state (
  queryid      bigint primary key,
  role         text,
  calls        bigint not null,
  rows         bigint not null,
  query        text,
  window_start timestamptz,
  seen_at      timestamptz not null default now()
);

comment on table public.vault_read_state is
  'What the vault watch saw on its last run, per statement, so the next run can compute a delta instead of a total.';

create table if not exists public.vault_read_alerts (
  id           bigserial primary key,
  detected_at  timestamptz not null default now(),
  rule         text not null,
  role         text,
  calls_delta  bigint,
  rows_delta   bigint,
  query        text,
  window_start timestamptz
);

comment on table public.vault_read_alerts is
  'One row per detection by the vault watch. Rules: bulk_rows (more than 5 rows per call), pattern_read (names matched by like/ilike or order by name with no equality), unexpected_role (a role other than postgres or service_role read the vault), window_reset (statistics reset - treated as unknown, never as zero). Limits: pg_stat_statements.track is top, so reads inside security-definer functions are invisible; there are no per-event timestamps, only counters since window_start.';

create index if not exists vault_read_alerts_recent on public.vault_read_alerts (detected_at desc);

-- service_role is named here because it is not revoked by the line above it, and that is measured
-- rather than assumed: on 19 Dec this migration ran, and service_role still held all seven privileges
-- on both tables afterwards. The cause is in pg_default_acl for schema public -
-- `{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}` - so every table created in public
-- inherits full service_role rights from its grantor, postgres. Revoking them works because postgres
-- is the grantor (unlike vault.decrypted_secrets, whose grant is held from supabase_admin and cannot
-- be revoked here). Revoking only public, anon and authenticated leaves the two tables readable by
-- the key that sits on the production path, which is the exact exposure this watch exists to notice.
revoke all on table public.vault_read_state from public, anon, authenticated, service_role;
revoke all on table public.vault_read_alerts from public, anon, authenticated, service_role;

/**
 * The rule, alone and testable: given what a statement did since the last run, which alert - if any.
 * Kept separate from the capture so a test can pin the shapes without needing real statistics.
 */
create or replace function public.suly_vault_read_rule(
  p_role text,
  p_calls bigint,
  p_rows bigint,
  p_query text
)
returns text
language sql
immutable
as $$
  select case
    when coalesce(p_calls, 0) <= 0 then null
    when p_role is not null and p_role not in ('postgres', 'service_role') and coalesce(p_rows, 0) > 0
      then 'unexpected_role'
    when coalesce(p_rows, 0)::numeric / p_calls > 5
      then 'bulk_rows'
    when coalesce(p_rows, 0) > 0
      and (p_query ilike '%like%' or p_query ilike '%order by name%')
      and p_query not like '%= $%'
      then 'pattern_read'
    else null
  end;
$$;

comment on function public.suly_vault_read_rule(text, bigint, bigint, text) is
  'The alert this statement earns, or null. Legitimate by-name reads (where name = $1, where id = $1) return null by design.';

revoke all on function public.suly_vault_read_rule(text, bigint, bigint, text) from public, anon, authenticated;

/**
 * One run of the watch: capture, compare, alert, remember. Returns the number of rows written.
 */
create or replace function public.suly_vault_read_watch()
returns integer
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'extensions'
as $$
declare
  v_reset timestamptz;
  v_known timestamptz;
  v_alerts integer := 0;
begin
  select stats_reset into v_reset from pg_stat_statements_info limit 1;
  select min(window_start) into v_known from public.vault_read_state;

  -- A reset is unknown, not quiet. One row says so and the baseline is rebuilt from what is there.
  if v_known is not null and v_reset is distinct from v_known then
    insert into public.vault_read_alerts (rule, role, calls_delta, rows_delta, query, window_start)
    values ('window_reset', null, null, null,
            format('statistics reset: window was %s, now %s', coalesce(v_known::text, 'unknown'), coalesce(v_reset::text, 'unknown')),
            v_reset);
    v_alerts := v_alerts + 1;
    delete from public.vault_read_state;
  end if;

  with live as (
    select s.queryid,
           r.rolname as role,
           s.calls,
           s.rows,
           s.query
    from pg_stat_statements s
    left join pg_roles r on r.oid = s.userid
    where s.query ilike '%from vault.secrets%'
       or s.query ilike '%from vault.decrypted_secrets%'
  ),
  delta as (
    select l.queryid, l.role, l.calls, l.rows, l.query,
           greatest(l.calls - coalesce(st.calls, 0), 0) as calls_delta,
           greatest(l.rows - coalesce(st.rows, 0), 0) as rows_delta
    from live l
    left join public.vault_read_state st on st.queryid = l.queryid
  ),
  fired as (
    select d.*, public.suly_vault_read_rule(d.role, d.calls_delta, d.rows_delta, d.query) as rule
    from delta d
  ),
  written as (
    insert into public.vault_read_alerts (rule, role, calls_delta, rows_delta, query, window_start)
    select f.rule, f.role, f.calls_delta, f.rows_delta, f.query, v_reset
    from fired f
    where f.rule is not null
    returning 1
  )
  select count(*) into v_alerts from written;

  insert into public.vault_read_state (queryid, role, calls, rows, query, window_start, seen_at)
  select l.queryid, l.role, l.calls, l.rows, l.query, v_reset, now()
  from (
    select s.queryid, r.rolname as role, s.calls, s.rows, s.query
    from pg_stat_statements s
    left join pg_roles r on r.oid = s.userid
    where s.query ilike '%from vault.secrets%'
       or s.query ilike '%from vault.decrypted_secrets%'
  ) l
  on conflict (queryid) do update
    set role = excluded.role,
        calls = excluded.calls,
        rows = excluded.rows,
        query = excluded.query,
        window_start = excluded.window_start,
        seen_at = excluded.seen_at;

  return v_alerts;
end;
$$;

comment on function public.suly_vault_read_watch() is
  'One run of the vault watch: capture, compare with the last run, write alerts, remember. Runs hourly from pg_cron as postgres.';

revoke all on function public.suly_vault_read_watch() from public, anon, authenticated;

do $job$
declare
  v_job_id bigint;
begin
  select jobid into v_job_id from cron.job where jobname = 'suly-vault-read-watch' limit 1;
  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;
  perform cron.schedule(
    'suly-vault-read-watch',
    '17 * * * *',
    'select public.suly_vault_read_watch();'
  );
end;
$job$;

commit;
