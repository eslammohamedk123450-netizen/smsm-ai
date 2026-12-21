-- The person who asked for a reminder can see their own reminders.
--
-- user_tasks was created closed to clients on purpose: RLS on, no policies, every client grant
-- revoked, and suly_tasks_self() as the one door. That door is still granted to authenticated, and it
-- still works. But a real account asking for its reminders got 42501 "permission denied for table
-- user_tasks" - something reads the table directly rather than through the function - and the person
-- who asked for a reminder could not see it. A reminder its owner cannot see is a reminder that does
-- not exist, from where he is standing.
--
-- So the table opens for exactly one verb, on exactly one role, filtered by RLS to the owner:
--   select to authenticated, using (user_id = auth.uid())
-- Nothing else opens: no insert, update or delete for a client, anon gets nothing, and the functions
-- stay the only way to change a task. RLS is what keeps it to the owner; the grant only lets the
-- request reach RLS.

begin;

grant select on table public.user_tasks to authenticated;

drop policy if exists user_tasks_owner_select on public.user_tasks;
create policy user_tasks_owner_select
  on public.user_tasks
  for select
  to authenticated
  using (user_id = auth.uid());

commit;
