-- A card belongs to the chat it was posted in.
--
-- The buttons carry an approval id, and without this column that id would answer from any chat the
-- same person talks to the bot in. The claim is still single-use; this makes it single-chat too, so a
-- callback lifted out of one conversation and replayed in another finds nothing.

alter table public.mail_send_approvals add column if not exists telegram_chat_id bigint;

create or replace function public.mail_send_claim(p_id uuid, p_user_id uuid, p_decision text, p_chat_id bigint default null)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'auth'
as $$
declare
  claimed public.mail_send_approvals;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'denied') then
    raise exception 'invalid decision' using errcode = '22023';
  end if;

  update public.mail_send_approvals
    set status = case when p_decision = 'approved' then 'approved' else 'denied' end,
        decided_at = now()
    where id = p_id
      and user_id = p_user_id
      and status = 'pending'
      and expires_at > now()
      -- A card with no recorded chat can only be answered by a tap that names no chat, so a missing
      -- chat id never widens the gate.
      and (p_chat_id is null or telegram_chat_id is null or telegram_chat_id = p_chat_id)
    returning * into claimed;

  if claimed.id is null then
    return jsonb_build_object('claimed', false);
  end if;

  return jsonb_build_object(
    'claimed', true,
    'status', claimed.status,
    'draft_id', claimed.draft_id,
    'thread_id', claimed.thread_id,
    'kind', claimed.kind,
    'subject', claimed.subject,
    'to_addresses', claimed.to_addresses,
    'body_length', claimed.body_length
  );
end;
$$;

revoke all on function public.mail_send_claim(uuid, uuid, text, bigint) from public, anon, authenticated;
grant execute on function public.mail_send_claim(uuid, uuid, text, bigint) to service_role;
