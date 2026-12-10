begin;

-- A cause for every time the person is told the service is under pressure.
--
-- The person reads one sentence and nothing else: no step, no provider, no model, no code. That only
-- works if the cause is written down on the way out, so this table holds what identifies the failure
-- afterwards: the request id it belongs to, the stage that failed, the model that was serving, the
-- reason as the system names it, and the first part of whatever the model actually returned.
--
-- Additive only. Nothing reads this table from the app; it is read by whoever investigates a report
-- of "server pressure", by request id.
--
-- Rows are written by the service role only, from the router's own failure path.

create table if not exists public.suly_turn_failures (
  id uuid primary key default gen_random_uuid(),
  request_id text,
  user_id uuid references auth.users(id) on delete set null,
  conversation_id uuid,
  step text not null default 'turn',
  model_identifier text,
  reason text not null,
  detail text,
  raw_excerpt text,
  created_at timestamptz not null default now()
);

create index if not exists suly_turn_failures_request_idx
  on public.suly_turn_failures (request_id, created_at desc);

create index if not exists suly_turn_failures_user_idx
  on public.suly_turn_failures (user_id, created_at desc);

alter table public.suly_turn_failures enable row level security;

-- No policy: the table is written and read by the service role only. A person never reads it, and
-- the app never asks for it.

revoke all on public.suly_turn_failures from public, anon, authenticated;

commit;

-- Rollback (run by hand; kept out of the migrations directory on purpose):
--   drop table if exists public.suly_turn_failures;
