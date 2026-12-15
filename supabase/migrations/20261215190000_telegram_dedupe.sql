-- Two doors that could speak twice, and one that could speak without being asked.
--
-- On 15 Dec at 18:29:08 an assistant row appeared in his thread with no message from him, no
-- request row and no model id, carrying the exact text she had said thirteen minutes earlier at
-- 18:15:43. The only code that writes an assistant row without a turn is POST /deliver in
-- telegram-webhook, and it had no key: no job id, no delivery id, no unique constraint, no record of
-- who called it. Anything holding the service token could post the same text twice and it would look
-- exactly like her answering him.
--
-- The Telegram update door had the same shape from the other side: the only dedupe was a Set in
-- memory inside one function instance, so a redelivery to a fresh instance ran the whole turn again.
--
-- This migration gives both doors a durable key, and gives a delivered row the ids that say what
-- produced it.
--
-- Nothing here deletes or rewrites a message. The rows already stored stay exactly as they are.

begin;

-- 1. A Telegram update is claimed once, on any instance, for as long as this row lives.
create table if not exists public.telegram_updates_seen (
  update_id bigint primary key,
  chat_id bigint,
  claimed_at timestamptz not null default now()
);

-- 2. A delivery is claimed once per key. A key is the caller's delivery id when it has one, and
--    otherwise the chat and the exact text, so an identical repeat is caught even by a caller that
--    was never taught to send an id.
create table if not exists public.telegram_deliveries (
  delivery_key text primary key,
  delivery_id text,
  job_id text,
  chat_id bigint,
  user_id uuid,
  conversation_id uuid,
  text_sha256 text,
  message_id uuid,
  claimed_at timestamptz not null default now()
);

create index if not exists telegram_deliveries_conversation_idx
  on public.telegram_deliveries (conversation_id, claimed_at desc);

alter table public.telegram_updates_seen enable row level security;
alter table public.telegram_deliveries enable row level security;
revoke all on table public.telegram_updates_seen from public, anon, authenticated;
revoke all on table public.telegram_deliveries from public, anon, authenticated;
grant all on table public.telegram_updates_seen to service_role;
grant all on table public.telegram_deliveries to service_role;

-- 3. The claim itself. `on conflict do nothing` plus `found` is the whole mechanism: the first caller
--    gets true and runs, every later caller gets false and does nothing.
create or replace function public.suly_claim_telegram_update(
  p_update_id bigint,
  p_chat_id bigint default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if p_update_id is null then
    return true;
  end if;
  insert into public.telegram_updates_seen (update_id, chat_id)
  values (p_update_id, p_chat_id)
  on conflict (update_id) do nothing;
  return found;
end;
$fn$;

revoke all on function public.suly_claim_telegram_update(bigint, bigint) from public, anon, authenticated;
grant execute on function public.suly_claim_telegram_update(bigint, bigint) to service_role;

-- A delivery key that repeats inside the window is refused; outside it, the same words may
-- legitimately be sent again (a reminder that says the same thing tomorrow is not a duplicate).
create or replace function public.suly_claim_telegram_delivery(
  p_delivery_key text,
  p_delivery_id text default null,
  p_job_id text default null,
  p_chat_id bigint default null,
  p_user_id uuid default null,
  p_conversation_id uuid default null,
  p_text_sha256 text default null,
  p_window_minutes integer default 30
)
returns boolean
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_recent boolean;
begin
  if coalesce(btrim(p_delivery_key), '') = '' then
    return true;
  end if;
  select exists (
    select 1 from public.telegram_deliveries d
    where d.delivery_key = p_delivery_key
      and d.claimed_at > now() - make_interval(mins => greatest(coalesce(p_window_minutes, 30), 1))
  ) into v_recent;
  if v_recent then
    return false;
  end if;
  insert into public.telegram_deliveries (
    delivery_key, delivery_id, job_id, chat_id, user_id, conversation_id, text_sha256, claimed_at
  ) values (
    p_delivery_key, p_delivery_id, p_job_id, p_chat_id, p_user_id, p_conversation_id, p_text_sha256, now()
  )
  on conflict (delivery_key) do update set
    delivery_id = excluded.delivery_id,
    job_id = excluded.job_id,
    chat_id = excluded.chat_id,
    user_id = excluded.user_id,
    conversation_id = excluded.conversation_id,
    text_sha256 = excluded.text_sha256,
    claimed_at = excluded.claimed_at;
  return true;
end;
$fn$;

revoke all on function public.suly_claim_telegram_delivery(text, text, text, bigint, uuid, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.suly_claim_telegram_delivery(text, text, text, bigint, uuid, uuid, text, integer) to service_role;

-- 4. A delivered row says what delivered it. Nullable, because every row written before tonight has
--    no answer to that question and inventing one would be worse than the blank.
alter table public.suly_messages
  add column if not exists delivery_id text,
  add column if not exists job_id text;

comment on column public.suly_messages.delivery_id is
  'Set on a row a background job delivered, so a repeat is recognisable and a retry is traceable. Null on a turn.';
comment on column public.suly_messages.job_id is
  'The job that produced a delivered row. Null on a turn.';

create index if not exists suly_messages_delivery_idx
  on public.suly_messages (delivery_id)
  where delivery_id is not null;

-- 5. The claim tables are a rolling window, not an archive: an update id older than a week and a
--    delivery key older than a week cannot be redelivered by anything that still matters.
delete from public.telegram_updates_seen where claimed_at < now() - interval '7 days';
delete from public.telegram_deliveries where claimed_at < now() - interval '7 days';

commit;
