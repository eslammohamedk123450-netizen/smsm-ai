-- Rollback for 20261215010000_finish_request_keeps_the_served_text.
--
-- Restores the function exactly as 048_ai_request_idempotency_and_brain_safety wrote it, including
-- the line that discards the served text whenever a message id is present. Applied only if the new
-- behaviour has to go; it loses nothing that was already in the table (existing response_text values
-- stay as they are), it only stops new ones being written.

CREATE OR REPLACE FUNCTION public.suly_finish_ai_request(p_request_id uuid, p_user_id uuid, p_status text, p_response_message_id uuid DEFAULT NULL::uuid, p_response_text text DEFAULT NULL::text, p_response_metadata jsonb DEFAULT '{}'::jsonb, p_error_code text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
declare
  v_request public.suly_ai_requests%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_request_id is null or p_user_id is null
     or p_status not in ('completed', 'failed', 'cancelled')
     or coalesce(jsonb_typeof(p_response_metadata), 'null') <> 'object' then
    raise exception 'invalid AI request finalization' using errcode = '22023';
  end if;
  select * into v_request from public.suly_ai_requests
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
        response_text = case when p_response_message_id is null then p_response_text else null end,
        response_metadata = coalesce(p_response_metadata, '{}'::jsonb),
        error_code = case when p_status = 'completed' then null else left(p_error_code, 120) end,
        updated_at = now(),
        completed_at = case when p_status in ('completed', 'failed', 'cancelled') then now() else null end,
        lease_expires_at = now()
    where request_id = p_request_id and user_id = p_user_id;
  return jsonb_build_object('finalized', true, 'status', p_status);
end;
$function$
;
