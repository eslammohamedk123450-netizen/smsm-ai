-- Close the door a dropped function left open, on the functions that were a way in.
--
-- Measured live at 01:29 EET: every SECURITY DEFINER function in public granted EXECUTE to PUBLIC
-- ("=X/postgres" in proacl), and the anon key ships in the site bundle, so a visitor could call any
-- of them through PostgREST. Three of these take p_user_id and check nothing else, so a stranger
-- could write, rewrite or delete a row in any account's memory - and memory loads into every later
-- turn, so that is not a data problem, it is a personality problem.
--
-- Only the functions that are genuinely a way in are closed here: callable by PostgREST (a real
-- return type, not trigger), writing data, and no check on who is calling. The rest are listed for
-- the morning rather than changed at half past one.
--
-- The two self-scoped readers keep their authenticated grant because the site calls them with the
-- user's own JWT; they only ever read the caller's rows.

revoke all on function public.suly_memory_stamp(uuid, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.suly_memory_stamp(uuid, text, text, text, integer) to service_role;

revoke all on function public.suly_memory_settle(uuid, uuid, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.suly_memory_settle(uuid, uuid, text, text, text, integer) to service_role;

revoke all on function public.suly_memory_stamp_drop(uuid, uuid) from public, anon, authenticated;
grant execute on function public.suly_memory_stamp_drop(uuid, uuid) to service_role;

revoke all on function public.suly_requeue_agent_task_job(uuid, text) from public, anon, authenticated;
grant execute on function public.suly_requeue_agent_task_job(uuid, text) to service_role;

revoke all on function public.suly_claim_turn_delivery(text, uuid) from public, anon, authenticated;
grant execute on function public.suly_claim_turn_delivery(text, uuid) to service_role;

revoke all on function public.suly_work_list_self(integer) from public, anon;
grant execute on function public.suly_work_list_self(integer) to service_role, authenticated;

revoke all on function public.suly_memory_list_self_scoped(text, integer) from public, anon;
grant execute on function public.suly_memory_list_self_scoped(text, integer) to service_role, authenticated;
