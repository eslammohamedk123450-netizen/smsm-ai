-- The request-log screen queried this table as `authenticated` and got an empty body every time:
-- RLS was on with no policy, so the screen told every user "no requests" while the table held 1521
-- rows. That is not protection, it is a dead screen - an empty result that looks like an answer.
--
-- The rows are per-user: 1521 rows, 405 distinct owners, and zero rows with a null user_id, so no
-- real row is hidden by an owner-only rule. Read-only on purpose - writes stay revoked
-- (20261219150000_revoke_ai_request_events_writes.sql) and the ai-router keeps writing as
-- service_role, which bypasses RLS.
-- The policy is inert without the privilege: the earlier migration in this pair revoked insert,
-- update and delete from authenticated, and a policy on a table you cannot select from protects
-- nothing and fixes nothing. So the read is granted here, deliberately, and only the read.
grant select on table public.suly_ai_request_events to authenticated;

-- Re-runnable: the policy was applied on the live database before this file existed, so creating it
-- blind would raise "already exists" on the one database where the effect is real.
drop policy if exists suly_ai_request_events_owner_select on public.suly_ai_request_events;
create policy suly_ai_request_events_owner_select on public.suly_ai_request_events
  for select to authenticated
  using (user_id = auth.uid());

do $policies$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public'
       and tablename = 'suly_ai_request_events'
       and cmd = 'SELECT'
       and 'authenticated' = any (roles)
       and coalesce(qual, '') ilike '%auth.uid()%'
  ) then
    raise exception 'the owner-select policy on suly_ai_request_events is missing';
  end if;
  if not has_table_privilege('authenticated', 'public.suly_ai_request_events', 'select') then
    raise exception 'authenticated cannot select from suly_ai_request_events, so the policy is inert';
  end if;
  if has_table_privilege('authenticated', 'public.suly_ai_request_events', 'insert,update,delete') then
    raise exception 'authenticated holds a write privilege on suly_ai_request_events';
  end if;
  if not (select relrowsecurity from pg_class where relname = 'suly_ai_request_events') then
    raise exception 'suly_ai_request_events has RLS off, so the policy would not apply';
  end if;
end;
$policies$;
