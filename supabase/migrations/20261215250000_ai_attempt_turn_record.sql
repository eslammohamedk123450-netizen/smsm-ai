-- One row answers what happened on a turn.
--
-- Tonight a turn could not be explained from the record: a 429, an empty answer and a rejected key
-- all left the same thing behind, because the attempt row carried the model, the status and the
-- duration and nothing about the question, the answer, the tokens or the message it belonged to.
-- The columns below are added to the table that already exists rather than a second table beside it:
-- one place that answers "what happened on this turn" is worth more than a tidier schema, and two
-- tables guarantee two truths that disagree within a month.
--
-- cost_usd stays null until there is a real price per model. A placeholder here would be worse than
-- the empty column: it would look like money that was accounted for.

alter table public.ai_model_attempt_logs
  add column if not exists request_text text,
  add column if not exists response_text text,
  add column if not exists turn_id uuid,
  add column if not exists user_message_id uuid,
  add column if not exists assistant_message_id uuid,
  add column if not exists cost_usd numeric(12, 6);

comment on column public.ai_model_attempt_logs.request_text is
  'What was asked on this attempt: the user turn as the model received it.';
comment on column public.ai_model_attempt_logs.response_text is
  'What was answered on this attempt: the text the model returned, before any of our own words.';
comment on column public.ai_model_attempt_logs.turn_id is
  'The turn the attempt belongs to: the id of the user message that opened it.';
comment on column public.ai_model_attempt_logs.user_message_id is
  'The suly_messages row of the question, so a log row can be followed to the message he sent.';
comment on column public.ai_model_attempt_logs.assistant_message_id is
  'The suly_messages row of the answer, so a log row can be followed to the message he saw.';
comment on column public.ai_model_attempt_logs.cost_usd is
  'Null until a real price per model exists. Never a placeholder.';

create index if not exists ai_model_attempt_logs_turn_id_idx
  on public.ai_model_attempt_logs (turn_id)
  where turn_id is not null;

-- Rollback: drop index ai_model_attempt_logs_turn_id_idx; alter table public.ai_model_attempt_logs
--   drop column if exists request_text, drop column if exists response_text,
--   drop column if exists turn_id, drop column if exists user_message_id,
--   drop column if exists assistant_message_id, drop column if exists cost_usd;
