-- The 8pm report records the message Telegram accepted, by Telegram's own id.
--
-- Measured 20 Dec: company_reports said telegram_delivered = true for three days and nothing could
-- point at any of the messages, because the row carried a verdict and no id. The id comes from the
-- send response; a row without one says "the destination accepted and returned no id", which is a
-- weaker claim than the one beside it and is now visible as such.
--
-- Additive and safe to run twice: guarded column add, nullable, no backfill, and nothing reads it
-- that did not exist before. Dropping it is equally safe.
begin;

alter table public.company_reports
  add column if not exists telegram_message_id bigint;

comment on column public.company_reports.telegram_message_id is
  'Telegram''s own message_id for the report it accepted. Null when nothing was sent, or when the send returned no id.';

commit;
