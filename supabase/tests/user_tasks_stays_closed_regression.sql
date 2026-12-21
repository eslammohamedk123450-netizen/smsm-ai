-- Regression: user_tasks stays closed to clients, and suly_tasks_self() stays the one way in.
--
-- 21 Dec: the table was opened for select to authenticated because a 42501 looked like a person who
-- could not see his own reminders. It was not: the statement that failed had `set local role anon` in
-- front of it, written as a proof step, and the real path - the page calling suly_tasks_self() - had
-- been working since the table was created. The grant, the policy and the rollback were removed.
--
-- The lesson is the one this file enforces: the next person who sees a 42501 will be one query away
-- from opening the table again. So the closed state is asserted here, in both directions - the table
-- is shut, and the door that is supposed to be open is open. A test that only checked the first half
-- would pass on a database where the function had also been revoked, and the person would lose his
-- reminders with every check green.
--
-- Checked against pg_catalog, not the tree: a grant and a policy live in the database, and a migration
-- in the repo says what someone meant, not what the database holds.
do $$
declare
  v_rls boolean;
  v_auth_select boolean;
  v_anon_select boolean;
  v_policies integer;
  v_secdef boolean;
  v_exec boolean;
begin
  -- 1. RLS on. With the grants revoked this is belt and braces, and it is the design.
  select c.relrowsecurity into v_rls
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'user_tasks';
  if v_rls is not true then
    raise exception 'user_tasks_stays_closed_regression: RLS is off on user_tasks';
  end if;

  -- 2. authenticated holds no SELECT on the table.
  select has_table_privilege('authenticated', 'public.user_tasks', 'SELECT') into v_auth_select;
  if v_auth_select then
    raise exception 'user_tasks_stays_closed_regression: authenticated can select user_tasks - the door is suly_tasks_self(), not the table';
  end if;

  -- 3. anon holds no SELECT either. A leaked anon key is the cheapest credential to find.
  select has_table_privilege('anon', 'public.user_tasks', 'SELECT') into v_anon_select;
  if v_anon_select then
    raise exception 'user_tasks_stays_closed_regression: anon can select user_tasks';
  end if;

  -- 4. No policy on the table at all. A policy without a grant changes nothing today and is the first
  -- half of tomorrow's opening, so it is refused while it is still only a policy.
  select count(*) into v_policies
  from pg_policies where schemaname = 'public' and tablename = 'user_tasks';
  if v_policies <> 0 then
    raise exception 'user_tasks_stays_closed_regression: % policy(ies) on user_tasks; the table is meant to have none', v_policies;
  end if;

  -- 5. The door is open: SECURITY DEFINER, and authenticated may execute it. Without this half the
  -- test would pass on a database where the person cannot reach his own reminders.
  select p.prosecdef into v_secdef
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'suly_tasks_self' and p.pronargs = 0;
  if v_secdef is not true then
    raise exception 'user_tasks_stays_closed_regression: suly_tasks_self() is missing or is not SECURITY DEFINER';
  end if;
  select has_function_privilege('authenticated', 'public.suly_tasks_self()', 'EXECUTE') into v_exec;
  if v_exec is not true then
    raise exception 'user_tasks_stays_closed_regression: authenticated cannot execute suly_tasks_self() - the person cannot reach his own reminders';
  end if;
end;
$$;
