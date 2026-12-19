-- What this undoes, and what it cannot.
--
-- The sweep wrote three things on a step it closed: status = 'failed', completed_at, and a marker in
-- result - closed_by = 'sweep' together with reason 'workspace_stranded' (a step under a workspace the
-- sweep closed) or 'step_orphaned' (a step left in flight under a workspace that had already ended).
--
-- The marker is removed here, and only on the rows the sweep marked: a step closed for any other
-- reason carries no closed_by = 'sweep', so it is not touched. The reason is removed only when it is
-- one of the sweep's own two values, because the marker overwrote whatever 'reason' the row held
-- before and the old value is gone - so it is not restored, it is only not left behind pretending to
-- be the row's own.
--
-- It does NOT reopen the steps, and that is deliberate. The status the row held before the close was
-- never recorded, so "reopen" could only mean writing 'running' onto a row whose work ended hours ago
-- - the false statement this sweep existed to remove. A step that genuinely has to be reopened is a
-- decision made from that row's own history, one row at a time.
update public.agent_workspace_steps
   set result = result - 'reason'
 where result ->> 'closed_by' = 'sweep'
   and result ->> 'reason' in ('workspace_stranded', 'step_orphaned');

update public.agent_workspace_steps
   set result = result - 'closed_by'
 where result ->> 'closed_by' = 'sweep';

do $rollback$
begin
  if exists (select 1 from public.agent_workspace_steps where result ->> 'closed_by' = 'sweep') then
    raise exception 'a step still carries closed_by=sweep after the rollback';
  end if;
end;
$rollback$;
