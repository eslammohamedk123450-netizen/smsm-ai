-- The card that asks before a message leaves, and the one row that makes a tap send once.
--
-- A tap arrives minutes after the turn that posted the card, so the approval cannot live on the
-- request row: that request is finished by then. It lives here instead, with the exact draft it
-- sends, and `mail_send_claim` flips it out of 'pending' exactly once. A second tap finds nothing
-- to claim and sends nothing, which is the whole point of the table.

create table if not exists public.mail_send_approvals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  request_id uuid not null,
  -- The person's own words for this send. The card is only an approval for those words.
  user_operation text not null,
  kind text not null check (kind in ('reply', 'new')),
  -- What gets sent: a draft that already exists in his Gmail, so what he approved is a thing he can
  -- also open in Gmail.
  draft_id text not null,
  thread_id text,
  to_addresses text[] not null default '{}',
  subject text not null default '',
  body text not null default '',
  body_length integer not null default 0,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'denied', 'sent', 'failed', 'expired')),
  telegram_message_id bigint,
  sent_message_id text,
  failure_reason text,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  sent_at timestamptz,
  expires_at timestamptz not null default now() + interval '30 minutes'
);

create index if not exists mail_send_approvals_open
  on public.mail_send_approvals (user_id, status, created_at desc);

alter table public.mail_send_approvals enable row level security;

-- Only the service role touches this table; a person reaches it through a card, never a query.
drop policy if exists mail_send_approvals_service_only on public.mail_send_approvals;
create policy mail_send_approvals_service_only on public.mail_send_approvals
  for all using (coalesce(auth.role(), '') = 'service_role') with check (coalesce(auth.role(), '') = 'service_role');

-- One tap, one claim. Returns the row when this call is the one that claimed it, and nothing at all
-- on a second tap, an expired card, or a card that belongs to someone else.
create or replace function public.mail_send_claim(p_id uuid, p_user_id uuid, p_decision text)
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

-- Records what happened after a claim, so a card that was tapped is never left silent.
create or replace function public.mail_send_finish(
  p_id uuid,
  p_user_id uuid,
  p_status text,
  p_message_id text default null,
  p_reason text default null
)
returns boolean
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'auth'
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_status not in ('sent', 'failed') then
    raise exception 'invalid finish status' using errcode = '22023';
  end if;

  update public.mail_send_approvals
    set status = p_status,
        sent_message_id = case when p_status = 'sent' then p_message_id else sent_message_id end,
        failure_reason = case when p_status = 'failed' then p_reason else failure_reason end,
        sent_at = case when p_status = 'sent' then now() else sent_at end
    where id = p_id
      and user_id = p_user_id
      and status = 'approved';
  return found;
end;
$$;

revoke all on function public.mail_send_claim(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.mail_send_finish(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.mail_send_claim(uuid, uuid, text) to service_role;
grant execute on function public.mail_send_finish(uuid, uuid, text, text, text) to service_role;
