-- Undo 20261214230000_agent_memory_outcome.sql. The column is nullable and carries no data of its
-- own, so dropping it loses only the marker: every row it touched goes back to null, which is the
-- state all 20 of the account's rows are in today.
alter table public.agent_memories drop column if exists outcome;
