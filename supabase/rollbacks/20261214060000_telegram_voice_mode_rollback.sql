-- Rollback for 20261214060000_telegram_voice_mode.sql.
--
-- Drops the per-chat flag. Safe on its own: the column is additive with a default, and the webhook
-- treats a missing column as "off", so a rolled-back database keeps every chat answering as it did
-- before voice mode existed. Any chat that had the mode on loses the flag, not the messages.
alter table public.telegram_chats
  drop column if exists voice_mode;
