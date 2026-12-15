-- Rollback for 20261215160000_memory_fact_key.sql
--
-- What it undoes, and how it knows what to undo:
--   1. every row this migration archived is named in admin_audit_logs with action
--      'memory_rekey_archive' and the migration id in new_value. That is the set, and it is the only
--      set that goes back to 'active'. Rows archived by anything else - including the earlier
--      cleanups - are left exactly as they are.
--   2. every key goes back to the scheme the write function used before this migration:
--      md5(lower(btrim(content))), which is computable from the row, so nothing has to have been
--      recorded per row. Rows already holding that key are left alone.
--   3. the function is dropped, so nothing can compute a fact key afterwards.
--
-- This file is run by hand, not by the deploy lane: a rollback is a decision, and the person making
-- it should see what it will touch first. Run the select below before the rest.

-- What goes back to active:
-- select target_id, old_value->>'memory_key' as previous_key, old_value->>'scope' as scope,
--        old_value->>'kind' as kind
--   from public.admin_audit_logs
--  where action = 'memory_rekey_archive'
--    and new_value->>'migration' = '20261215160000';

begin;

-- 1. the archived set goes back to active
update public.agent_memories m
set status = 'active'
from public.admin_audit_logs a
where a.action = 'memory_rekey_archive'
  and a.new_value->>'migration' = '20261215160000'
  and a.target_table = 'agent_memories'
  and a.target_id = m.id::text
  and m.status = 'archived';

-- 2. the keys go back to the pre-migration scheme, which is computable from the row itself.
--    A collision here means two rows hold the same content, which the unique index then refuses:
--    that is a decision for a person, not something this file should resolve by deleting one.
update public.agent_memories
set memory_key = md5(lower(btrim(content)))
where memory_key is distinct from md5(lower(btrim(content)));

-- 3. nothing can compute a fact key any more
drop function if exists public.suly_memory_fact_key(text);

commit;
