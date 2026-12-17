-- A request with no conversation is not his spending.
--
-- suly_service_user_request_budget already exempts a conversation flagged is_test, and its own
-- comment says a request with no conversation counts as his. It does - and that is how 221 probe
-- turns recorded on his account between 9 and 15 Dec were charged to his request allowance. They
-- sit outside any current window, so they are not blocking him today; the next probe turn would be.
--
-- A turn that carries no conversation is not a turn a person had: the door reads conversation_id
-- from the body and keeps null when it is absent, so an unattributed row is exactly the shape of a
-- harness call. This makes that shape stop counting against him.
--
-- Nothing is deleted and nothing is rewritten: the rows stay, the count stops including them.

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

  -- A request in a conversation flagged is_test is not his spending, and neither is a request that
  -- names no conversation at all: the flag cannot be read from a row that does not exist, and the
  -- shape of such a row is a harness call rather than a turn someone had.
  select count(*), min(r.created_at) into v_used, v_oldest
  from public.suly_ai_requests r
  where r.user_id = p_user_id
    and r.created_at >= now() - make_interval(mins => v_window)
    and r.conversation_id is not null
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
