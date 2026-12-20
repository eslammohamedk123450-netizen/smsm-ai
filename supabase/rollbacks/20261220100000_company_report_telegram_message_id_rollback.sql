-- Rollback for 20261220100000_company_report_telegram_message_id.sql: drop the column the migration
-- added.
--
-- Safe to run today: the column was created by this migration, it is nullable, and the only writer is
-- the code in the same commit - which returns null in every row until a send reports an id. Nothing
-- reads it. Dropping it loses at most the ids written since the migration landed, and those are
-- recoverable from Telegram itself for the messages that were sent.
--
-- If this is ever run after other code starts reading it, that code has to go first; a rollback that
-- drops a column out from under a reader is not a rollback.

begin;

alter table public.company_reports drop column if exists telegram_message_id;

commit;
