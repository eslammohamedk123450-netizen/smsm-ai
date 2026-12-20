-- Two maintenance functions were granted to PUBLIC - which includes anon - and both are SECURITY
-- DEFINER, so anyone holding the anon key could run them as the owner. Neither has any
-- authorization check of its own:
--   * suly_cleanup_daily deletes conversations, messages, memories and dependent rows past an age
--     window, in batches.
--   * suly_purge_model_input_text nulls request_text and response_text on ai_model_attempt_logs.
--
-- Measured 20 Dec 2026 before the change: has_function_privilege('anon', ...) = true for both,
-- acl = `=X/postgres,postgres=X/postgres,service_role=X/postgres`.
--
-- A previous migration ran `revoke all on function public.suly_cleanup_daily(text) from anon,
-- authenticated` - and it did nothing, because the grant is to PUBLIC and not to those two roles.
-- That statement is still in pg_stat_statements and the privilege survived it. Naming the roles
-- that appear to have access is not the same as naming the grant that gives it.
--
-- The two cron jobs (suly-cleanup-daily at 03:23, suly_purge_model_input_text at 03:17) run as
-- postgres, the owner, which keeps execute without a grant.
revoke execute on function public.suly_cleanup_daily(text) from public;
grant execute on function public.suly_cleanup_daily(text) to service_role;
revoke execute on function public.suly_purge_model_input_text(integer) from public;
grant execute on function public.suly_purge_model_input_text(integer) to service_role;

do $grants$
begin
  if has_function_privilege('anon', 'public.suly_cleanup_daily(text)', 'execute')
     or has_function_privilege('authenticated', 'public.suly_cleanup_daily(text)', 'execute')
     or has_function_privilege('anon', 'public.suly_purge_model_input_text(integer)', 'execute')
     or has_function_privilege('authenticated', 'public.suly_purge_model_input_text(integer)', 'execute') then
    raise exception 'a client role can still execute a destructive maintenance function';
  end if;
  if not has_function_privilege('postgres', 'public.suly_cleanup_daily(text)', 'execute')
     or not has_function_privilege('postgres', 'public.suly_purge_model_input_text(integer)', 'execute') then
    raise exception 'the owner lost execute, and the cron jobs run as the owner';
  end if;
end;
$grants$;
