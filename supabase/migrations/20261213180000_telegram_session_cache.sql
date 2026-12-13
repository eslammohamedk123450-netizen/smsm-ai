-- 20261213180000_telegram_session_cache.sql
--
-- One row per account: the short-lived access token the bot minted for it, so the next
-- message does not pay the two auth round trips again.
--
-- Why: the edge runtime shuts an isolate down within seconds of its last request, so the
-- in-memory cache in telegram-webhook/session.ts almost never survives between two of a
-- person's messages. Measured on 13 Dec: minting a session plus the router's cold start was
-- 1.6-3.8s of the 4.5-9.8s a Telegram answer took, the largest single piece of it.
--
-- What is stored: the same access token the router already accepts, expiring with it (1h),
-- readable only by the service role. No password, no refresh token, and a row past its
-- expiry is ignored and replaced.

begin;

create table if not exists public.telegram_user_sessions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  access_token text not null,
  expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);

create index if not exists telegram_user_sessions_expiry_idx
  on public.telegram_user_sessions (expires_at);

alter table public.telegram_user_sessions enable row level security;

-- No policy on purpose: nothing but the service role reads this table.
revoke all on public.telegram_user_sessions from anon, authenticated;
grant all on public.telegram_user_sessions to service_role;

comment on table public.telegram_user_sessions is
  'Short-lived sessions the Telegram bot minted per account. Service role only: no policy, no client grants.';

commit;

-- The ledger row, so this migration is recorded as applied the way every other one is.
insert into supabase_migrations.schema_migrations (version, name)
values ('20261213180000', 'telegram_session_cache')
on conflict (version) do nothing;

