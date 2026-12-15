-- Every attempt row can say what it was for, and what it cost.
--
-- The memory judgement asks the model one internal question after every delivered reply, and wrote no
-- row at all: a cost he pays on every turn was invisible. Measured on his key, one judgement is about
-- 404 tokens (prompt 271, completion 133). These columns let that call be recorded as its own attempt
-- with route 'memory_judgement' and its own token counts, so the number is measured, not estimated.

alter table public.ai_model_attempt_logs
  add column if not exists route text,
  add column if not exists prompt_tokens integer,
  add column if not exists completion_tokens integer;

comment on column public.ai_model_attempt_logs.route is
  'What the call was for: a chat turn, a memory_judgement, a probe. Null on rows written before this column existed.';
