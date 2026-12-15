-- The cost of a turn, on the row that is the turn.
--
-- Measured on 15 Dec: an account could read its own messages and its own loop steps, and neither
-- said what the turn cost. The tokens existed only in ai_model_attempt_logs, which is admin-only, so
-- every measurement of a prompt's size depended on somebody with a service role relaying numbers
-- between lanes. That dependency cost an hour and produced one measurement that could not exist.
--
-- These are the turn's totals, and a turn's total is the sum of every call it made: the loop answers
-- in more than one call, and the engine sums them. The memory judgement writes its own attempt row
-- with its own tokens; those are not the reply's and are not folded in here.
--
-- Null means not recorded, never zero. A historical row must not read as "this turn was free".
--
-- No new policy: the owner already reads their own messages, so the account can read this with the
-- same token it reads the reply with.

alter table public.suly_messages
  add column if not exists prompt_tokens integer,
  add column if not exists completion_tokens integer;

comment on column public.suly_messages.prompt_tokens is
  'Prompt tokens for the whole turn, summed over every model call it made. Null when not recorded.';
comment on column public.suly_messages.completion_tokens is
  'Completion tokens for the whole turn, summed over every model call it made. Null when not recorded.';
