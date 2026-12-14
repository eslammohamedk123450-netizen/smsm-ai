-- suly_finish_ai_request keeps the sentence the person read.
--
-- The router reads the served sentence back from the message row it just wrote and passes it as
-- p_response_text. This function then threw it away: `case when p_response_message_id is null then
-- p_response_text else null end` writes null on every completed turn that persisted a message, which
-- is every completed turn. On 15 Dec four completed requests had an empty response_text while the
-- message rows held the answers, so a reader could not compare what she said to anything without
-- opening the chat by hand.
--
-- The text now lands beside the id. Nothing else in the function changes: the ownership check, the
-- already-completed short circuit, the "completed requires a persisted response" refusal and the
-- lease release are all as 048 wrote them. The signature is unchanged, so grants and callers are
-- untouched.
create or replace function public.suly_finish_ai_request(
  p_request_id uuid,
  p_user_id uuid,
  p_status text,
  p_response_message_id uuid default null,
  p_response_text text default null,
  p_response_metadata jsonb default '{}'::jsonb,
  p_error_code text default null
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_request public.suly_ai_requests%rowtype;
begin
  select * into v_request
  from public.suly_ai_requests
  where request_id = p_request_id and user_id = p_user_id
  for update;

  if not found then
    return jsonb_build_object('finalized', false, 'error', 'request_not_found');
  end if;
  if v_request.status = 'completed' then
    return jsonb_build_object('finalized', false, 'already_completed', true,
      'response_message_id', v_request.response_message_id);
  end if;
  if v_request.status <> 'running' then
    return jsonb_build_object('finalized', false, 'status', v_request.status);
  end if;
  if p_response_message_id is not null and not exists (
    select 1 from public.suly_messages m
    where m.id = p_response_message_id
      and m.request_id = p_request_id
      and m.user_id = p_user_id
      and m.role = 'assistant'
  ) then
    raise exception 'response message does not belong to this AI request' using errcode = '23514';
  end if;
  if p_status = 'completed' and p_response_message_id is null
     and (p_response_text is null or length(p_response_text) = 0) then
    raise exception 'completed AI request requires a persisted response' using errcode = '23514';
  end if;
  update public.suly_ai_requests
    set status = p_status,
        response_message_id = coalesce(p_response_message_id, response_message_id),
        -- The one line this migration exists for. A sentence that was served is kept whether or not
        -- it also has a message id; coalesce keeps an earlier text if a caller passes none.
        response_text = coalesce(p_response_text, response_text),
        response_metadata = coalesce(p_response_metadata, '{}'::jsonb),
        error_code = case when p_status = 'completed' then null else left(p_error_code, 120) end,
        updated_at = now(),
        completed_at = case when p_status in ('completed', 'failed', 'cancelled') then now() else null end,
        lease_expires_at = now()
    where request_id = p_request_id and user_id = p_user_id;
  return jsonb_build_object('finalized', true, 'status', p_status);
end;
$function$;

revoke all on function public.suly_finish_ai_request(uuid, uuid, text, uuid, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.suly_finish_ai_request(uuid, uuid, text, uuid, text, jsonb, text) to service_role;
