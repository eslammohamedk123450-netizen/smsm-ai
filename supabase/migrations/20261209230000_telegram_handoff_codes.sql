-- The one-tap handoff: the app mints a code, Telegram redeems it.
--
-- Linking from Telegram needs a Google sign-in inside a browser. Linking from
-- the app needs nothing at all: the user is already signed in there, so the app
-- asks for a code and opens `https://t.me/<bot>?start=<code>`. The bot spends
-- the code the moment it arrives and the account is linked, with no second
-- sign-in and no password in a chat.
--
-- A code is single-use, short-lived, and stored only as a SHA-256 hash, so a
-- copy of this table cannot be replayed into a link.

begin;

create table if not exists public.telegram_handoff_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  user_email text,
  code_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  consumed_by_telegram_user_id bigint
);

comment on table public.telegram_handoff_codes is
  'One-tap Telegram linking codes minted by the signed-in app. Written and read only by the telegram-webhook function; stored as hashes only.';

create index if not exists telegram_handoff_codes_user_idx
  on public.telegram_handoff_codes (user_id, created_at desc);

create index if not exists telegram_handoff_codes_expiry_idx
  on public.telegram_handoff_codes (expires_at)
  where consumed_at is null;

alter table public.telegram_handoff_codes enable row level security;

revoke all on public.telegram_handoff_codes from anon, authenticated;
grant all on public.telegram_handoff_codes to service_role;

commit;
