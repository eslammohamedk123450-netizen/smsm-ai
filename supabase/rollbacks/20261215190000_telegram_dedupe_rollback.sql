-- Rollback for 20261215190000_telegram_dedupe.
--
-- The two columns on suly_messages are dropped with the rest: they were written by the same change,
-- and a delivered row from before it has no value in them to keep. The messages themselves are not
-- touched - nothing in the migration rewrote a row, so nothing here has to restore one.

begin;

drop index if exists public.suly_messages_delivery_idx;

alter table public.suly_messages
  drop column if exists delivery_id,
  drop column if exists job_id;

drop function if exists public.suly_claim_telegram_delivery(text, text, text, bigint, uuid, uuid, text, integer);
drop function if exists public.suly_claim_telegram_update(bigint, bigint);

drop table if exists public.telegram_deliveries;
drop table if exists public.telegram_updates_seen;

commit;
