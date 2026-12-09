-- Telegram channel: account links, one-time linking secrets, and the thread a
-- Telegram chat continues in.
--
-- All three tables are service-role only. The webhook is the only reader and
-- writer; no signed-in client can see who is linked to whom, and a stolen
-- client session cannot forge a link. RLS is enabled with no policies, and the
-- client roles are revoked explicitly so a future grant cannot open them by
-- accident.

begin;

create table if not exists public.telegram_links (
  telegram_user_id bigint primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  user_email text,
  telegram_username text,
  telegram_first_name text,
  linked_at timestamptz not null default now(),
  last_seen_at timestamptz,
  revoked_at timestamptz
);

comment on table public.telegram_links is
  'One row per Telegram account that completed the linking step. Written and read only by the telegram-webhook function.';

create index if not exists telegram_links_user_idx
  on public.telegram_links (user_id)
  where revoked_at is null;

create table if not exists public.telegram_link_requests (
  id uuid primary key default gen_random_uuid(),
  telegram_user_id bigint not null,
  telegram_chat_id bigint not null,
  secret_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  attempts integer not null default 0
);

comment on table public.telegram_link_requests is
  'Single-use linking secrets, stored only as a SHA-256 hash. A row is consumed the moment a link completes.';

create index if not exists telegram_link_requests_user_idx
  on public.telegram_link_requests (telegram_user_id, created_at desc);

create index if not exists telegram_link_requests_expiry_idx
  on public.telegram_link_requests (expires_at)
  where consumed_at is null;

create table if not exists public.telegram_chats (
  telegram_chat_id bigint primary key,
  telegram_user_id bigint not null,
  conversation_id uuid references public.suly_conversations (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.telegram_chats is
  'Which suly conversation a Telegram chat continues in, so the app and the bot share one thread.';

alter table public.telegram_links enable row level security;
alter table public.telegram_link_requests enable row level security;
alter table public.telegram_chats enable row level security;

revoke all on public.telegram_links from anon, authenticated;
revoke all on public.telegram_link_requests from anon, authenticated;
revoke all on public.telegram_chats from anon, authenticated;

grant all on public.telegram_links to service_role;
grant all on public.telegram_link_requests to service_role;
grant all on public.telegram_chats to service_role;

commit;
