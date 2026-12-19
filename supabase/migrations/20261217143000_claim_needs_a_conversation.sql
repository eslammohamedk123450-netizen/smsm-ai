-- A claimed request names the conversation it belongs to.
--
-- `suly_claim_ai_request` used to accept a null conversation: it validated one when it was there
-- and stored null when it was not. Two things followed. The row was recorded against nobody, so
-- nobody could say what it was for; and once `suly_service_user_request_budget` stopped counting a
-- request with no conversation, a turn with no conversation cost nothing at all.
--
-- The doors have been closed first, in this order, and this is the last step:
--   * `site-chat` refuses a turn with no conversation (aa99c543).
--   * `brain-router` opens and attaches the task's conversation before it calls the router.
--   * `company` opens one conversation for the run and puts its id in every department's request.
--   * `agent-task-scheduler` fails a run whose conversation could not be opened instead of sending
--     it bare.
--
-- What is left here is the rule itself, at the one place every turn passes through: a claim with
-- no conversation raises. The sentence the caller reads is the router's own, and the cause is
-- written down with this message in it, so a caller that still sends null is visible rather than
-- quiet.
--
-- The probe is not this migration's business: a harness turn is expected to carry a conversation
-- flagged is_test, which the budget already exempts. Until that lane sends one, its turns will fail
-- loudly here - which is the point, and the reason this migration ships after that change and not
-- before it.

create or replace function public.suly_claim_ai_request(
  p_request_id uuid,
  p_user_id uuid,
  p_conversation_id uuid,
  p_user_message_id uuid,
  p_request_fingerprint text
)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'auth'
as $function$
declare
  v_request public.suly_ai_requests%rowtype;
  v_inserted integer := 0;
  v_message public.suly_messages%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_request_id is null or p_user_id is null
     or p_request_fingerprint is null
     or p_request_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid AI request claim' using errcode = '22023';
  end if;
  -- A claim with no conversation is a turn recorded against nobody: it cannot be attributed, it
  -- cannot be shown in a thread, and it cannot be counted. It is refused here rather than stored.
  if p_conversation_id is null then
    raise exception 'an AI request needs the conversation it belongs to' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.suly_conversations c
    where c.id = p_conversation_id and c.user_id = p_user_id
  ) then
    return jsonb_build_object('claimed', false, 'error', 'conversation_access_denied');
  end if;
  if p_user_message_id is not null and not exists (
    select 1 from public.suly_messages m
    where m.id = p_user_message_id
      and m.user_id = p_user_id
      and m.role = 'user'
      and m.conversation_id = p_conversation_id
  ) then
    return jsonb_build_object('claimed', false, 'error', 'user_message_access_denied');
  end if;

  insert into public.suly_ai_requests (
    request_id, user_id, conversation_id, user_message_id,
    request_fingerprint, status, lease_expires_at
  ) values (
    p_request_id, p_user_id, p_conversation_id, p_user_message_id,
    p_request_fingerprint, 'running', now() + interval '5 minutes'
  ) on conflict (request_id) do nothing;
  get diagnostics v_inserted = row_count;

  select * into v_request
  from public.suly_ai_requests
  where request_id = p_request_id
  for update;

  if not found then
    return jsonb_build_object('claimed', false, 'error', 'request_claim_unavailable');
  end if;
  if v_request.user_id <> p_user_id
     or v_request.conversation_id is distinct from p_conversation_id
     or v_request.user_message_id is distinct from p_user_message_id
     or v_request.request_fingerprint <> p_request_fingerprint then
    return jsonb_build_object('claimed', false, 'error', 'request_id_conflict');
  end if;
  if v_inserted = 1 then
    return jsonb_build_object('claimed', true, 'status', 'running');
  end if;
  if v_request.status = 'completed' then
    return jsonb_build_object(
      'claimed', false,
      'already_completed', true,
      'status', v_request.status,
      'response_message_id', v_request.response_message_id,
      'response_text', v_request.response_text,
      'response_metadata', v_request.response_metadata
    );
  end if;
  if v_request.status = 'running' and v_request.lease_expires_at <= now() then
    -- Recover work after an Edge Function crash. The five-minute lease is
    -- longer than configured model timeouts; all final writes remain fenced by
    -- the unique request_id on suly_messages and this status row.
    update public.suly_ai_requests
      set lease_expires_at = now() + interval '5 minutes', updated_at = now()
      where request_id = p_request_id;
    return jsonb_build_object('claimed', true, 'status', 'running', 'recovered', true);
  end if;
  if v_request.status = 'running' then
    -- Recover the narrow crash window after the assistant row was saved but
    -- before the request lifecycle was finalized.
    select * into v_message
    from public.suly_messages
    where request_id = p_request_id and role = 'assistant'
      and user_id = p_user_id
    limit 1;
    if found then
      update public.suly_ai_requests
        set status = 'completed', response_message_id = v_message.id,
            response_text = null, completed_at = coalesce(completed_at, now()),
            updated_at = now(), lease_expires_at = now()
        where request_id = p_request_id;
      return jsonb_build_object(
        'claimed', false,
        'already_completed', true,
        'status', 'completed',
        'response_message_id', v_message.id,
        'response_text', null,
        'response_metadata', v_request.response_metadata
      );
    end if;
    return jsonb_build_object('claimed', false, 'in_progress', true, 'status', 'running');
  end if;
  return jsonb_build_object(
    'claimed', false,
    'terminal', true,
    'status', v_request.status,
    'error_code', v_request.error_code,
    'response_message_id', v_request.response_message_id,
    'response_text', v_request.response_text,
    'response_metadata', v_request.response_metadata
  );
end;
$function$;
