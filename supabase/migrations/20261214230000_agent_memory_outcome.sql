-- agent_memories.outcome: a request line says whether an outcome stands behind it.
--
-- A task line («طلب منّي: ...») used to be written for any turn where work ran, so a reader could
-- not tell a request that was answered from a request that only ran. The write path now refuses a
-- turn that did not finish, and this column is how the row itself says which it is.
--
-- Nullable, no default, no backfill: every row written before this migration keeps null, which
-- reads as "written before the rule, outcome unknown". The two values are the only two meanings.
-- A third meaning gets its own migration rather than a widened constraint in place.
alter table public.agent_memories
  add column if not exists outcome text
  constraint agent_memories_outcome_check check (outcome in ('answered', 'ran_only'));
