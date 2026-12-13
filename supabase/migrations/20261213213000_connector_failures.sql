-- Every connector failure that reaches a person also reaches us.
--
-- His rule, in his words: the person is told the service is not available right now and does not feel
-- a big outage, and we are sent the error so we fix it. One row per distinct failure, keyed by a
-- fingerprint of toolkit, failing call, vendor status and vendor reason, so a fault that repeats on
-- every message is one line with a rising count rather than a flood.
--
-- first_seen and last_seen tell a new fault from one that has been running for days, and resolved_at
-- lets the watcher say once that a fault stopped.
create table if not exists public.suly_connector_failures (
  fingerprint text primary key,
  toolkit text not null,
  call text not null,
  status integer,
  reason text,
  occurrences integer not null default 1,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  reported_at timestamptz,
  resolved_at timestamptz
);

create or replace function public.suly_record_connector_failure(
  p_fingerprint text,
  p_toolkit text,
  p_call text,
  p_status integer,
  p_reason text
) returns void
language sql
security definer
set search_path = public
as $$
  insert into public.suly_connector_failures (fingerprint, toolkit, call, status, reason)
  values (p_fingerprint, p_toolkit, p_call, p_status, p_reason)
  on conflict (fingerprint) do update
    set occurrences = public.suly_connector_failures.occurrences + 1,
        last_seen = now(),
        status = excluded.status,
        reason = excluded.reason,
        resolved_at = null;
$$;

revoke all on public.suly_connector_failures from public, anon, authenticated;
