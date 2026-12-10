begin;

-- A cause for every time the app itself tells the person the service is under pressure.
--
-- The router writes its own causes (suly_turn_failures). This is the other half: a timeout, a broken
-- reply, a parse failure or a 5xx that the app sees before or instead of the server. His rule is any
-- error in the app, and an app-side failure that shows the sentence with no row is exactly the defect
-- he named, so the app reports a code and the row lands here.
--
-- What it can never hold: message text, prompt text, model output, a URL, an attachment name or a
-- token. The columns are a closed code, the surface, the platform and app version, an optional
-- request id hint, and the device clock kept as a hint only. The server time is the row's time.
--
-- Written only by the `client-failure-report` edge function with the service role, after it has
-- verified the caller's token. RLS is on with no policies: a client cannot read this table, not even
-- its own rows, so a report can never become a way to see somebody else's failures.

create table if not exists public.suly_client_failures (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  code text not null,
  surface text not null,
  platform text not null,
  app_version text not null,
  request_id text,
  occurred_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists suly_client_failures_user_idx
  on public.suly_client_failures (user_id, created_at desc);

create index if not exists suly_client_failures_created_idx
  on public.suly_client_failures (created_at);

alter table public.suly_client_failures enable row level security;

revoke all on public.suly_client_failures from public, anon, authenticated;

-- Retention is thirty days and it is a job, not a sentence in a document.
create or replace function public.suly_purge_client_failures()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.suly_client_failures
   where created_at < now() - interval '30 days';
end;
$$;

revoke all on function public.suly_purge_client_failures() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    -- A job with this name may already exist from an earlier run. Tolerate that; do not tolerate
    -- failing to create it. An exception handler around the schedule call would let the migration
    -- commit with no retention job, and a table that grows forever with nobody watching is worse
    -- than a migration that aborts.
    if exists (select 1 from cron.job where jobname = 'suly-purge-client-failures') then
      perform cron.unschedule('suly-purge-client-failures');
    end if;
    -- Once a day, off the hour. The delete is one indexed range on a small table.
    perform cron.schedule(
      'suly-purge-client-failures',
      '23 3 * * *',
      'select public.suly_purge_client_failures();'
    );
  else
    raise notice 'pg_cron is not installed: suly_client_failures has no retention job yet';
  end if;
end;
$$;

commit;

-- Rollback (run by hand; kept out of the migrations directory on purpose):
--   select cron.unschedule('suly-purge-client-failures');
--   drop function if exists public.suly_purge_client_failures();
--   drop table if exists public.suly_client_failures;
