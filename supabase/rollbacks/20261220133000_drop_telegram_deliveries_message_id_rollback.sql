-- This file is the ROLLBACK for 20261220133000_drop_telegram_deliveries_message_id: it puts the
-- dropped column back. The commit that added this file is titled "Add message_id column to
-- telegram_deliveries table", which reads as if a column was being added to the product. It was not:
-- the column was dropped in the same change, and this is the way back. The commit message is wrong
-- and is left wrong on purpose - history is not rewritten - so the correction lives here, where
-- whoever reads the log will look next.

alter table public.telegram_deliveries
  add column if not exists message_id uuid;
