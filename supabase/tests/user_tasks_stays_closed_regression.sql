-- user_tasks stays closed, and the doors that serve it stay open.
--
-- RUNBOOK.md says a client reaches a closed table through a SECURITY DEFINER function and never through a
-- table grant. This file is what makes that sentence true for user_tasks, and for the goals tables whose
-- streak numbers come out of suly_goal_checkins.
--
-- Read-only: every check is a catalog or privilege question. Nothing is written.
do $$
declare
  v_policies integer;
begin
  -- 1. user_tasks is closed: RLS on, no policies, no client privilege of any kind.
  if not (select relrowsecurity from pg_class where oid = 'public.user_tasks'::regclass) then
    raise exception 'user_tasks must keep RLS enabled';
  end if;

  select count(*) into v_policies from pg_policy where polrelid = 'public.user_tasks'::regclass;
  if v_policies <> 0 then
    raise exception 'user_tasks must keep zero policies, found %', v_policies;
  end if;

  if has_table_privilege('authenticated', 'public.user_tasks', 'SELECT')
     or has_table_privilege('authenticated', 'public.user_tasks', 'INSERT')
     or has_table_privilege('authenticated', 'public.user_tasks', 'UPDATE')
     or has_table_privilege('authenticated', 'public.user_tasks', 'DELETE')
     or has_table_privilege('anon', 'public.user_tasks', 'SELECT') then
    raise exception 'user_tasks must grant no table privilege to a client role';
  end if;

  -- 2. The client door is the self function, and it stays callable.
  if not has_function_privilege('authenticated', 'public.suly_tasks_self()', 'EXECUTE') then
    raise exception 'suly_tasks_self() must remain callable by authenticated: it is the only client path to reminders';
  end if;

  -- 3. The per-user helper behind it is not a client door.
  if has_function_privilege('authenticated', 'public.suly_tasks_for(uuid)', 'EXECUTE') then
    raise exception 'suly_tasks_for(uuid) takes a user id: it must not be callable by a client role';
  end if;

  -- 4. suly_goal_checkins is closed and read through the goals door, not directly.
  if has_table_privilege('authenticated', 'public.suly_goal_checkins', 'SELECT') then
    raise exception 'suly_goal_checkins must grant no select to authenticated';
  end if;
  if has_function_privilege('authenticated', 'public.suly_goals_for(uuid)', 'EXECUTE') then
    raise exception 'suly_goals_for(uuid) takes a user id: it must not be callable by a client role';
  end if;
  if not has_function_privilege('authenticated', 'public.suly_goals_self()', 'EXECUTE') then
    raise exception 'suly_goals_self() must remain callable: the goals list and its streaks come through it';
  end if;
  if pg_get_functiondef('public.suly_goals_self()'::regprocedure) not ilike '%suly_goals_for%' then
    raise exception 'suly_goals_self() must keep calling suly_goals_for(), which is where the check-in numbers are read';
  end if;

  -- 5. published_sites, if it still exists, is closed like the rest.
  if to_regclass('public.published_sites') is not null
     and has_table_privilege('authenticated', 'public.published_sites', 'SELECT') then
    raise exception 'published_sites must grant no select to authenticated';
  end if;
end;
$$;

select 'PASS: user_tasks closed with suly_tasks_self as its only door; goal check-ins read through suly_goals_self' as result;
