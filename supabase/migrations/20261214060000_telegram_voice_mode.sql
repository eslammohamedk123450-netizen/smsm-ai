-- Voice mode: the chat where he talks and she answers out loud.
--
-- One flag per chat, because the mode belongs to the conversation he is having, not to the
-- account: the same person can type on the site and talk in the bot. Default false, so every
-- chat that existed before this column keeps behaving exactly as it did.
--
-- Additive and idempotent: the deployed webhook reads this column, so it has to exist before the
-- function that asks for it is deployed, and it must not fail if it is applied twice.

alter table public.telegram_chats
  add column if not exists voice_mode boolean not null default false;

comment on column public.telegram_chats.voice_mode is
  'Whether this Telegram chat is in voice mode: every answer is also spoken, and a recording is answered by voice.';
