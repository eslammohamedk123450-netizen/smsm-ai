-- What asking for a step cost, on the step's own row.
--
-- The call that produced the step, never the turn. The turn's total is on the assistant message row
-- (20261215350000), so nobody has to add step rows up to learn what a turn cost - and nobody adds
-- them up and counts the reply's own call twice, or the memory judgement's tokens with them.
--
-- Read step by step, a tool turn says which call paid for which step: a search that cost 2,400 ms and
-- four thousand prompt tokens is visible as that step, not as an average over the turn.
--
-- Null means the provider said nothing about that call. It does not mean zero.
--
-- suly_direct_steps already carries its owner-read policy and `grant select ... to authenticated`
-- from 20261215300000_read_grants, and a table grant covers columns added later, so the account reads
-- these with the token it already uses.

alter table public.suly_direct_steps
  add column if not exists prompt_tokens integer,
  add column if not exists completion_tokens integer;

comment on column public.suly_direct_steps.prompt_tokens is
  'Prompt tokens of the model call that asked for this step. Not the turn total; see suly_messages.';
comment on column public.suly_direct_steps.completion_tokens is
  'Completion tokens of the model call that asked for this step. Not the turn total; see suly_messages.';
