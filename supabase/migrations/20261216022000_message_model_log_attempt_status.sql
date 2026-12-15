-- The live constraint, written down so a fresh database has it.
--
-- The tree's only constraint on this column was ('success','error'), so a decline row was rejected
-- and four 22:59 declines vanished without a word. The widening was applied to the live database by
-- hand before this file existed: the live change came first, and this migration is the record of it,
-- not the cause. Measured live at 01:29 EET, pg_get_constraintdef:
--   CHECK (attempt_status = ANY (ARRAY['success','error','timeout','empty','cancelled','declined']))
-- Without this file a fresh database rejects every decline row and the blindness comes back.
alter table public.suly_message_model_log
  drop constraint if exists suly_message_model_log_attempt_status_check;

alter table public.suly_message_model_log
  add constraint suly_message_model_log_attempt_status_check
  check (attempt_status in ('success', 'error', 'timeout', 'empty', 'cancelled', 'declined'));
