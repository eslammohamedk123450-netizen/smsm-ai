begin;

-- Accounting for every turn: which model served it, and which models failed on the way there.
--
-- The log row existed but only carried a model and a duration, so a failed attempt could not be
-- told apart from a served one and a fallback was invisible. Two columns fix that: the status of
-- the attempt, and the reason when it failed.
--
-- Additive only. Nothing reads these columns yet except the router that writes them, and a row
-- written before this migration keeps status 'success', which is what it was: only served turns
-- were logged.

alter table public.suly_message_model_log
  add column if not exists attempt_status text not null default 'success',
  add column if not exists error_code text;

alter table public.suly_message_model_log
  drop constraint if exists suly_message_model_log_attempt_status_check;

alter table public.suly_message_model_log
  add constraint suly_message_model_log_attempt_status_check
  check (attempt_status in ('success', 'error'));

create index if not exists suly_message_model_log_turn_idx
  on public.suly_message_model_log (user_id, created_at desc);

commit;

-- Rollback (run by hand; kept out of the migrations directory on purpose):
--   drop index if exists public.suly_message_model_log_turn_idx;
--   alter table public.suly_message_model_log drop constraint if exists suly_message_model_log_attempt_status_check;
--   alter table public.suly_message_model_log drop column if exists error_code;
--   alter table public.suly_message_model_log drop column if exists attempt_status;
