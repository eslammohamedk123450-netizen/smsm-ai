drop policy if exists user_tasks_owner_select on public.user_tasks;
revoke select on table public.user_tasks from authenticated;
