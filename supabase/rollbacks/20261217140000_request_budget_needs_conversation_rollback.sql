-- Rollback for 20261217140000_request_budget_needs_conversation.
--
-- Restores the function exactly as it was, including counting a request that names no conversation.
-- No rows were touched by the migration, so nothing else has to be undone.

create or replace function public.suly_service_user_request_budget(p_user_id uuid, p_window_minutes integer DEFAULT NULL::integer)
returns table(used integer, request_limit integer, window_minutes integer, minutes_until_oldest_expires integer)
language plpgsql
stable security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_window integer;
  v_limit integer;
  v_used integer;
  v_oldest timestamptz;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  select s.window_minutes into v_window from public.suly_user_request_limit_settings s where s.id;
  v_window := coalesce(p_window_minutes, v_window, 60);

  select l.request_limit into v_limit from public.suly_user_request_limits l where l.user_id = p_user_id;
  if v_limit is null then
    select s.default_limit into v_limit from public.suly_user_request_limit_settings s where s.id;
  end if;
  v_limit := coalesce(v_limit, 60);

  select count(*), min(r.created_at) into v_used, v_oldest
  from public.suly_ai_requests r
  where r.user_id = p_user_id
    and r.created_at >= now() - make_interval(mins => v_window)
    and not exists (
      select 1 from public.suly_conversations c
      where c.id = r.conversation_id and c.is_test is true
    );

  return query select
    coalesce(v_used, 0),
    v_limit,
    v_window,
    case
      when v_oldest is null then v_window
      else greatest(1, ceil(extract(epoch from (v_oldest + make_interval(mins => v_window) - now())) / 60)::integer)
    end;
end;
$function$;
