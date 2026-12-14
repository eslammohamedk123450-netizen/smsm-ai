-- Rollback for 20261214190000_memory_feature_scope.sql
--
-- Run this to put the memory layer back exactly as it was before the feature tag:
--   1. the two functions return to their previous signatures (the 10-argument write path and the
--      3-argument read path). Their bodies come back by re-applying
--      supabase/migrations/20261213220000_memory_scopes.sql after this file, which is why this file
--      only drops the new signatures instead of re-writing the old bodies by hand;
--   2. the feature column and its index are dropped, which discards every tag. A memory that was
--      written with a feature keeps its row and its content: only the tag is lost.
--
-- Dropping the column is the irreversible step. Take a copy of the tags first if they matter:
--   select id, user_id, feature from public.agent_memories where feature is not null;

begin;

drop function if exists public.suly_memory_write(uuid, text, text, text, text, text, integer, text, public.vector, text, text);
drop function if exists public.suly_memory_context(uuid, text, integer, text);

drop index if exists public.agent_memories_user_feature_idx;
alter table public.agent_memories drop constraint if exists agent_memories_feature_check;
alter table public.agent_memories drop column if exists feature;

commit;

-- After this file, re-apply supabase/migrations/20261213220000_memory_scopes.sql so the write and
-- read functions exist again with their previous bodies.
