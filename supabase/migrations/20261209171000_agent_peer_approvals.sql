-- Cross-user requests: one approval record per request.
--
-- The model is the owner's, in his words: a request arrives, it is shown to
-- him, he approves or refuses it, then it is executed and delivered. A request
-- that is never approved never reaches the other person. Work may be prepared
-- before approval; it may not be sent. Nothing happens on the agent's own
-- initiative, so there is no outbound path in this schema that skips a request.
--
-- Vocabulary matches the vault lane on purpose: allow_once, allow_always, a
-- usage ceiling. Two lanes, one set of words.
--
-- Additive only. Design: docs/architecture/agent-teams.md §9.

begin;

-- 1. The pair relationship --------------------------------------------------
-- No link, no exchange. A link is per pair of users and is explicit; there is
-- no global switch that lets agents talk to agents.

create table if not exists public.agent_peer_links (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  peer_user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked')),
  -- What may be shared, what may be asked, what may never be. Enumerated, not
  -- a boolean, and `never` wins over the other two.
  share jsonb not null default '[]'::jsonb,
  ask jsonb not null default '[]'::jsonb,
  never jsonb not null default '[]'::jsonb,
  -- Each owner sets its own side's role. An agent cannot claim a role.
  owner_role text not null default 'worker' check (owner_role in ('manager', 'worker')),
  peer_role text not null default 'worker' check (peer_role in ('manager', 'worker')),
  invited_by uuid references auth.users(id) on delete set null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint agent_peer_links_two_users check (owner_user_id <> peer_user_id),
  unique (owner_user_id, peer_user_id)
);

create index if not exists agent_peer_links_peer_idx
  on public.agent_peer_links (peer_user_id, status);

-- 2. Standing approvals -----------------------------------------------------
-- "Any request from this person, you may execute" - still shown, still
-- confirmed per request, and capped by the ceiling he set.

create table if not exists public.agent_peer_grants (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  peer_user_id uuid not null references auth.users(id) on delete cascade,
  ceiling integer not null check (ceiling between 1 and 1000),
  used integer not null default 0 check (used >= 0),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint agent_peer_grants_two_users check (owner_user_id <> peer_user_id),
  constraint agent_peer_grants_within_ceiling check (used <= ceiling),
  unique (owner_user_id, peer_user_id)
);

-- 3. One approval record per request ---------------------------------------

create table if not exists public.agent_peer_requests (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.agent_peer_links(id) on delete cascade,
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  peer_user_id uuid not null references auth.users(id) on delete cascade,
  asked text not null check (char_length(trim(asked)) between 1 and 2000),
  state text not null default 'received'
    check (state in ('received', 'shown', 'approved', 'refused', 'executed', 'delivered', 'expired', 'failed')),
  approval_scope text check (approval_scope in ('allow_once', 'allow_always')),
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  -- What the agent made before approval. Never sent on its own.
  prepared text,
  -- What was actually executed after approval, and what was delivered.
  artifact text,
  delivered text,
  received_at timestamptz not null default now(),
  shown_at timestamptz,
  executed_at timestamptz,
  delivered_at timestamptz,
  expires_at timestamptz not null default now() + interval '24 hours',
  constraint agent_peer_requests_two_users check (owner_user_id <> peer_user_id),
  -- The database refuses a delivery that has no approval and no execution
  -- behind it, whatever the application code believes.
  constraint agent_peer_requests_delivery_needs_approval check (
    state <> 'delivered'
    or (decided_by is not null and executed_at is not null and delivered_at is not null)
  ),
  constraint agent_peer_requests_execution_needs_approval check (
    state not in ('executed', 'delivered') or (decided_by is not null and decided_at is not null)
  )
);

create index if not exists agent_peer_requests_owner_idx
  on public.agent_peer_requests (owner_user_id, state, received_at desc);
create index if not exists agent_peer_requests_expiry_idx
  on public.agent_peer_requests (expires_at)
  where state in ('received', 'shown', 'approved', 'executed');

-- 4. Access ----------------------------------------------------------------
-- The owner reads his own requests and links. Writes are service-role only, so
-- a client cannot approve its own request or move a state by hand.

alter table public.agent_peer_links enable row level security;
alter table public.agent_peer_grants enable row level security;
alter table public.agent_peer_requests enable row level security;

drop policy if exists agent_peer_links_owner_read on public.agent_peer_links;
create policy agent_peer_links_owner_read on public.agent_peer_links
  for select to authenticated
  using (owner_user_id = auth.uid() or peer_user_id = auth.uid());

drop policy if exists agent_peer_grants_owner_read on public.agent_peer_grants;
create policy agent_peer_grants_owner_read on public.agent_peer_grants
  for select to authenticated using (owner_user_id = auth.uid());

drop policy if exists agent_peer_requests_owner_read on public.agent_peer_requests;
create policy agent_peer_requests_owner_read on public.agent_peer_requests
  for select to authenticated using (owner_user_id = auth.uid());

revoke all on public.agent_peer_links, public.agent_peer_grants, public.agent_peer_requests from anon, authenticated;
grant select on public.agent_peer_links, public.agent_peer_grants, public.agent_peer_requests to authenticated;
grant all on public.agent_peer_links, public.agent_peer_grants, public.agent_peer_requests to service_role;

-- 5. Receive ---------------------------------------------------------------
-- The only way a request exists. It requires an accepted link and two
-- different users; there is no RPC that creates outbound work.

create or replace function public.receive_agent_peer_request(
  p_link_id uuid,
  p_owner_user_id uuid,
  p_asked text,
  p_ttl_hours integer default 24
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.agent_peer_links%rowtype;
  v_request public.agent_peer_requests%rowtype;
  v_ttl integer := greatest(1, least(coalesce(p_ttl_hours, 24), 168));
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  select * into v_link from public.agent_peer_links
   where id = p_link_id and status = 'accepted'
     and (owner_user_id = p_owner_user_id or peer_user_id = p_owner_user_id);
  if not found then
    raise exception 'no_link' using errcode = '42501';
  end if;

  insert into public.agent_peer_requests (link_id, owner_user_id, peer_user_id, asked, expires_at)
  values (
    v_link.id,
    p_owner_user_id,
    case when v_link.owner_user_id = p_owner_user_id then v_link.peer_user_id else v_link.owner_user_id end,
    trim(p_asked),
    now() + make_interval(hours => v_ttl)
  )
  returning * into v_request;

  return jsonb_build_object('ok', true, 'request_id', v_request.id, 'state', v_request.state);
end;
$$;

-- 6. The state machine ------------------------------------------------------
-- received -> shown -> approved | refused -> executed -> delivered
-- Anything else is refused here, not by convention in the application.

create or replace function public.transition_agent_peer_request(
  p_request_id uuid,
  p_owner_user_id uuid,
  p_to text,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.agent_peer_requests%rowtype;
  v_grant public.agent_peer_grants%rowtype;
  v_scope text := nullif(p_payload ->> 'approval_scope', '');
  v_artifact text := nullif(p_payload ->> 'artifact', '');
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  select * into v_request from public.agent_peer_requests
   where id = p_request_id for update;
  if not found then
    raise exception 'unknown_request' using errcode = '22023';
  end if;
  if v_request.owner_user_id <> p_owner_user_id then
    raise exception 'not_owner' using errcode = '42501';
  end if;

  -- Silence is not approval: an unanswered request expires and stops there.
  if v_request.state in ('received', 'shown', 'approved', 'executed') and v_request.expires_at <= now() then
    update public.agent_peer_requests set state = 'expired' where id = p_request_id;
    return jsonb_build_object('ok', false, 'state', 'expired', 'reason', 'expired');
  end if;

  if not (
    (v_request.state = 'received' and p_to in ('shown', 'failed'))
    or (v_request.state = 'shown' and p_to in ('approved', 'refused', 'failed'))
    or (v_request.state = 'approved' and p_to in ('executed', 'failed'))
    or (v_request.state = 'executed' and p_to in ('delivered', 'failed'))
  ) then
    raise exception 'illegal_transition' using errcode = '22023';
  end if;

  if p_to = 'shown' then
    update public.agent_peer_requests set state = 'shown', shown_at = now() where id = p_request_id;

  elsif p_to in ('approved', 'refused') then
    if v_scope is null or v_scope not in ('allow_once', 'allow_always') then
      raise exception 'invalid_scope' using errcode = '22023';
    end if;

    if p_to = 'approved' and v_scope = 'allow_always' then
      select * into v_grant from public.agent_peer_grants
       where owner_user_id = v_request.owner_user_id
         and peer_user_id = v_request.peer_user_id
         and revoked_at is null
       for update;
      if not found then
        raise exception 'no_standing_grant' using errcode = '42501';
      end if;
      if v_grant.used >= v_grant.ceiling then
        raise exception 'ceiling_reached' using errcode = '22023';
      end if;
      update public.agent_peer_grants
         set used = used + 1, updated_at = now()
       where id = v_grant.id;
    end if;

    update public.agent_peer_requests
       set state = p_to,
           approval_scope = v_scope,
           decided_by = p_owner_user_id,
           decided_at = now()
     where id = p_request_id;

  elsif p_to = 'executed' then
    if v_artifact is null then
      raise exception 'missing_artifact' using errcode = '22023';
    end if;
    update public.agent_peer_requests
       set state = 'executed', artifact = v_artifact, executed_at = now()
     where id = p_request_id;

  elsif p_to = 'delivered' then
    -- The delivery guard the application cannot talk its way past.
    if v_request.approval_scope is null or v_request.decided_by is null then
      raise exception 'not_approved' using errcode = '42501';
    end if;
    if v_request.executed_at is null then
      raise exception 'not_executed' using errcode = '22023';
    end if;
    update public.agent_peer_requests
       set state = 'delivered',
           delivered = coalesce(v_artifact, v_request.artifact),
           delivered_at = now()
     where id = p_request_id;

  else
    update public.agent_peer_requests set state = 'failed' where id = p_request_id;
  end if;

  select * into v_request from public.agent_peer_requests where id = p_request_id;
  return jsonb_build_object('ok', true, 'state', v_request.state);
end;
$$;

-- 7. The audit line ---------------------------------------------------------
-- What the owner can read afterwards: who asked, what was asked, what was
-- approved, what was actually sent, and when.

create or replace function public.agent_peer_audit(p_request_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_request public.agent_peer_requests%rowtype;
  v_user uuid := auth.uid();
begin
  select * into v_request from public.agent_peer_requests where id = p_request_id;
  if not found then
    raise exception 'unknown_request' using errcode = '22023';
  end if;
  if v_user is null or (v_request.owner_user_id <> v_user and v_request.peer_user_id <> v_user) then
    raise exception 'not_owner' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'request_id', v_request.id,
    'peer_user_id', v_request.peer_user_id,
    'asked', v_request.asked,
    'state', v_request.state,
    'approval_scope', v_request.approval_scope,
    'decided_by', v_request.decided_by,
    'decided_at', v_request.decided_at,
    'executed_at', v_request.executed_at,
    'delivered_at', v_request.delivered_at,
    'prepared_summary', left(coalesce(v_request.prepared, ''), 160),
    'artifact_summary', left(coalesce(v_request.artifact, ''), 160)
  );
end;
$$;

revoke all on function public.receive_agent_peer_request(uuid, uuid, text, integer) from public, anon, authenticated;
revoke all on function public.transition_agent_peer_request(uuid, uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.agent_peer_audit(uuid) from public, anon;

grant execute on function public.receive_agent_peer_request(uuid, uuid, text, integer) to service_role;
grant execute on function public.transition_agent_peer_request(uuid, uuid, text, jsonb) to service_role;
grant execute on function public.agent_peer_audit(uuid) to authenticated;

commit;
