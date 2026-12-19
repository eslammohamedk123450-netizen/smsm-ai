-- suly_ai_request_events holds user_id, conversation_id and error_summary. `authenticated` held
-- SELECT, INSERT, UPDATE and DELETE on it while the table had RLS on and no policy at all, so the
-- grants did nothing - the absent policy was doing all the work. A grant with no purpose becomes a
-- hole the moment somebody adds a policy, and six months from now nobody can say why it was there.
--
-- Measured on 19 Dec 2026:
--   * privileges held by authenticated: select=true, insert=true, update=true, delete=true,
--     truncate=false, references=false
--   * policies on the table: none; relrowsecurity = true; no create/drop policy and no
--     enable row level security on this table in pg_stat_statements since the 3 Nov reset
--   * every real write is service_role: 410 and 2154 calls inserting, 452 updating; there is no
--     insert, update or delete by authenticated at all
--   * the ai-router reads and writes it as service_role, which keeps its rights
--
-- SELECT is deliberately left alone. A client path does query this table as authenticated - a
-- paged PostgREST GET ordered by created_at, 25 calls since 5 Nov - and got an empty body every
-- time because no policy exists. Revoking SELECT would turn that empty list into a permission
-- error without protecting a single row, so it stays until someone decides whether that screen
-- should exist at all. The writes are the part that was provably unused.
revoke insert, update, delete on table public.suly_ai_request_events from authenticated;

do $grants$
begin
  if has_table_privilege('authenticated', 'public.suly_ai_request_events', 'insert,update,delete') then
    raise exception 'authenticated still holds a write privilege on suly_ai_request_events';
  end if;
end;
$grants$;
