-- Invite-only admission, and the mutual consent that turns an invite into a friend.
--
-- Signup is invite-only: an account exists, but it is not admitted to anything until an invite is
-- accepted. `suly_profiles.admitted_at` is that line, and only `suly_accept_invite` can cross it, so
-- the wall is in the data rather than in one screen. The founder's own account is admitted here,
-- because there is nobody above him to invite him.
--
-- A connection is two-sided by construction: one person asks, the other answers, and a row in
-- `connections` exists only after both agreed. Until then the asker sees nothing about the person
-- they asked, and the person asked sees a display name and the note they were sent, nothing more.

begin;

alter table public.suly_profiles
  add column if not exists admitted_at timestamptz;

comment on column public.suly_profiles.admitted_at is
  'When an invite was accepted for this account. NULL means the account signed in but was never invited, and nothing in the product is open to it.';

-- The founder is the root of the invite tree.
update public.suly_profiles p
   set admitted_at = coalesce(p.admitted_at, p.created_at, now())
 where p.id = 'f980820b-f59d-453c-9df8-2b9afc695c74'
   and p.admitted_at is null;

/** Whether the signed-in account was admitted by an invite. The app asks this before it shows anything. */
create or replace function public.suly_am_i_admitted()
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    return false;
  end if;
  return exists (select 1 from public.suly_profiles p where p.id = v_user and p.admitted_at is not null);
end;
$$;

create table if not exists public.connection_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users (id) on delete cascade,
  target_id uuid not null references auth.users (id) on delete cascade,
  message text,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'withdrawn')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  check (requester_id <> target_id)
);

comment on table public.connection_requests is
  'One ask from one person to another. It becomes a connection only when the person asked accepts.';

create unique index if not exists connection_requests_one_open_per_pair
  on public.connection_requests (least(requester_id, target_id), greatest(requester_id, target_id))
  where status = 'pending';

create index if not exists connection_requests_target_idx
  on public.connection_requests (target_id, created_at desc)
  where status = 'pending';

create table if not exists public.connections (
  id uuid primary key default gen_random_uuid(),
  user_a uuid not null references auth.users (id) on delete cascade,
  user_b uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  check (user_a < user_b)
);

comment on table public.connections is
  'Two people who both agreed. user_a < user_b so a pair can only exist once, whichever way it was asked.';

create unique index if not exists connections_pair_once on public.connections (user_a, user_b);

alter table public.connection_requests enable row level security;
alter table public.connections enable row level security;

revoke all on table public.connection_requests from public, anon, authenticated;
revoke all on table public.connections from public, anon, authenticated;

/**
 * Asks one person whether they want to work together. Both sides must be admitted, an account cannot
 * ask itself, and one open ask per pair is enough: a second ask while the first is unanswered is
 * refused instead of piling up.
 */
create or replace function public.suly_request_connection(p_target_id uuid, p_message text default null)
returns table (status text)
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_target_id is null then
    raise exception 'target required' using errcode = '22023';
  end if;
  if p_target_id = v_user then
    return query select 'self'::text;
    return;
  end if;
  if not exists (select 1 from public.suly_profiles p where p.id = v_user and p.admitted_at is not null) then
    return query select 'not_admitted'::text;
    return;
  end if;
  if not exists (select 1 from public.suly_profiles p where p.id = p_target_id and p.admitted_at is not null) then
    return query select 'unknown_person'::text;
    return;
  end if;
  if exists (
    select 1 from public.connections c
     where (c.user_a = least(v_user, p_target_id) and c.user_b = greatest(v_user, p_target_id))
  ) then
    return query select 'already_connected'::text;
    return;
  end if;
  if exists (
    select 1 from public.connection_requests r
     where r.status = 'pending'
       and least(r.requester_id, r.target_id) = least(v_user, p_target_id)
       and greatest(r.requester_id, r.target_id) = greatest(v_user, p_target_id)
  ) then
    return query select 'already_asked'::text;
    return;
  end if;

  insert into public.connection_requests (requester_id, target_id, message)
  values (v_user, p_target_id, nullif(btrim(coalesce(p_message, '')), ''));

  return query select 'asked'::text;
end;
$$;

/**
 * Answers an ask. Only the person who was asked can answer, only while it is still pending, and only
 * their own yes creates the connection: the asker cannot accept on their behalf.
 */
create or replace function public.suly_respond_connection(p_request_id uuid, p_accept boolean)
returns table (status text)
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
  v_request public.connection_requests;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select * into v_request from public.connection_requests r where r.id = p_request_id for update;
  if not found then
    return query select 'unknown'::text;
    return;
  end if;
  if v_request.target_id <> v_user then
    return query select 'not_yours'::text;
    return;
  end if;
  if v_request.status <> 'pending' then
    return query select 'answered'::text;
    return;
  end if;

  update public.connection_requests r
     set status = case when p_accept then 'accepted' else 'declined' end,
         responded_at = now()
   where r.id = v_request.id;

  if p_accept then
    insert into public.connections (user_a, user_b)
    values (least(v_request.requester_id, v_request.target_id), greatest(v_request.requester_id, v_request.target_id))
    on conflict (user_a, user_b) do nothing;
    return query select 'connected'::text;
    return;
  end if;

  return query select 'declined'::text;
end;
$$;

/** The asks waiting on the caller's answer. A display name and the note sent, nothing else. */
create or replace function public.suly_connection_requests_self()
returns table (request_id uuid, requester_name text, message text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  return query
    select r.id, nullif(btrim(coalesce(p.full_name, '')), ''), r.message, r.created_at
      from public.connection_requests r
      left join public.suly_profiles p on p.id = r.requester_id
     where r.target_id = v_user
       and r.status = 'pending'
     order by r.created_at desc
     limit 50;
end;
$$;

/** The caller's own connections, after both sides agreed. Names only: no emails, no accounts. */
create or replace function public.suly_connections_self()
returns table (person_id uuid, display_name text, since timestamptz)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  return query
    select other.id, nullif(btrim(coalesce(other.full_name, '')), ''), c.created_at
      from public.connections c
      join public.suly_profiles other
        on other.id = case when c.user_a = v_user then c.user_b else c.user_a end
     where c.user_a = v_user or c.user_b = v_user
     order by c.created_at desc
     limit 200;
end;
$$;

/** The asks the caller has sent that are still unanswered. Nothing about the other person. */
create or replace function public.suly_my_connection_asks()
returns table (request_id uuid, status text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  return query
    select r.id, r.status, r.created_at
      from public.connection_requests r
     where r.requester_id = v_user
     order by r.created_at desc
     limit 100;
end;
$$;

revoke all on function public.suly_am_i_admitted() from public;
grant execute on function public.suly_am_i_admitted() to authenticated, service_role;

revoke all on function public.suly_request_connection(uuid, text) from public;
grant execute on function public.suly_request_connection(uuid, text) to authenticated, service_role;

revoke all on function public.suly_respond_connection(uuid, boolean) from public;
grant execute on function public.suly_respond_connection(uuid, boolean) to authenticated, service_role;

revoke all on function public.suly_connection_requests_self() from public;
grant execute on function public.suly_connection_requests_self() to authenticated, service_role;

revoke all on function public.suly_connections_self() from public;
grant execute on function public.suly_connections_self() to authenticated, service_role;

revoke all on function public.suly_my_connection_asks() from public;
grant execute on function public.suly_my_connection_asks() to authenticated, service_role;

-- Accepting an invite is also what admits the account: the invite is the only door in. The whole
-- function is restated here rather than patched, so the rule lives in one place.
create or replace function public.suly_accept_invite(p_code text)
returns table (accepted boolean, already boolean, reason text)
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_joiner uuid := auth.uid();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_invite public.invites;
  v_profile public.suly_profiles;
  v_spent integer;
begin
  if v_joiner is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if length(v_code) <> 10 then
    return query select false, false, 'unknown'::text;
    return;
  end if;

  select * into v_invite from public.invites i where i.code = v_code for update;
  if not found then
    return query select false, false, 'unknown'::text;
    return;
  end if;

  if v_invite.accepted_at is not null then
    if v_invite.accepted_by = v_joiner then
      return query select true, true, 'already_joined'::text;
      return;
    end if;
    return query select false, false, 'used'::text;
    return;
  end if;

  if v_invite.revoked_at is not null
     or (v_invite.expires_at is not null and v_invite.expires_at <= now()) then
    return query select false, false, 'expired'::text;
    return;
  end if;

  if v_invite.inviter_id = v_joiner then
    return query select false, false, 'self'::text;
    return;
  end if;

  if exists (select 1 from public.invite_joins j where j.joiner_id = v_joiner) then
    return query select false, false, 'already_member'::text;
    return;
  end if;

  -- Acceptance is the moment an invite is spent.
  update public.invite_allowances a
     set remaining = a.remaining - 1,
         updated_at = now()
   where a.user_id = v_invite.inviter_id
     and a.remaining > 0;
  get diagnostics v_spent = row_count;
  if v_spent = 0 then
    return query select false, false, 'no_invites'::text;
    return;
  end if;

  select * into v_profile from public.suly_profiles p where p.id = v_joiner;

  update public.invites i
     set accepted_at = now(),
         accepted_by = v_joiner
   where i.id = v_invite.id;

  insert into public.invite_joins (invite_id, inviter_id, joiner_id, joiner_name, joiner_email)
  values (
    v_invite.id,
    v_invite.inviter_id,
    v_joiner,
    nullif(btrim(coalesce(v_profile.full_name, '')), ''),
    v_profile.email
  );

  -- The invite is the only door in: the account is admitted here and nowhere else.
  update public.suly_profiles p
     set admitted_at = coalesce(p.admitted_at, now())
   where p.id = v_joiner;

  return query select true, false, 'joined'::text;
end;
$$;

revoke all on function public.suly_accept_invite(text) from public;
grant execute on function public.suly_accept_invite(text) to authenticated, service_role;

commit;
