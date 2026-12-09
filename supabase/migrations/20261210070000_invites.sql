-- Invites: a link that carries a person into Google sign-in, an allowance that pays for each
-- accepted invite, and a record of who joined so the inviter is told.
--
-- A link costs nothing to create and costs nothing until somebody accepts it. Acceptance is what
-- spends one invite from the inviter's allowance ("كل دعوة بتتخصم من رصيدك"), so a link that is
-- never opened, or is refused, never costs the inviter anything.
--
-- Nothing here is readable by a signed-in client directly. RLS is on with no policies and the client
-- roles are revoked, so a stolen session cannot enumerate who invited whom or read another person's
-- joiners. The functions at the bottom are the only doors, and each one is scoped to auth.uid().

begin;

create table if not exists public.invite_allowances (
  user_id uuid primary key references auth.users (id) on delete cascade,
  remaining integer not null default 0 check (remaining >= 0),
  granted_total integer not null default 0,
  updated_at timestamptz not null default now()
);

comment on table public.invite_allowances is
  'How many invites one account may hand out. Accepting one spends it; creating a link does not. No row means zero.';

create table if not exists public.invites (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  inviter_id uuid not null references auth.users (id) on delete cascade,
  note text,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id) on delete set null,
  revoked_at timestamptz
);

comment on table public.invites is
  'One row per invite link. The code is what appears in the link; the row belongs to the inviter.';

create index if not exists invites_inviter_idx
  on public.invites (inviter_id, created_at desc);

create unique index if not exists invites_accepted_once
  on public.invites (accepted_by)
  where accepted_by is not null;

create table if not exists public.invite_joins (
  id uuid primary key default gen_random_uuid(),
  invite_id uuid not null unique references public.invites (id) on delete cascade,
  inviter_id uuid not null references auth.users (id) on delete cascade,
  joiner_id uuid not null references auth.users (id) on delete cascade,
  joiner_name text,
  joiner_email text,
  joined_at timestamptz not null default now(),
  seen_at timestamptz
);

comment on table public.invite_joins is
  'The notification: who came in through which link. Read only by the inviter, through suly_invites_self.';

create unique index if not exists invite_joins_one_per_person
  on public.invite_joins (joiner_id);

create index if not exists invite_joins_inviter_idx
  on public.invite_joins (inviter_id, joined_at desc);

alter table public.invite_allowances enable row level security;
alter table public.invites enable row level security;
alter table public.invite_joins enable row level security;

revoke all on table public.invite_allowances from public, anon, authenticated;
revoke all on table public.invites from public, anon, authenticated;
revoke all on table public.invite_joins from public, anon, authenticated;

/**
 * Gives one account invites to hand out, and answers the new balance. Service role only: the app
 * never calls this, and a signed-in client cannot raise its own allowance.
 */
create or replace function public.suly_grant_invites(p_user_id uuid, p_count integer)
returns integer
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_remaining integer;
begin
  if p_user_id is null then
    raise exception 'user required' using errcode = '22023';
  end if;
  if p_count is null or p_count < 0 then
    raise exception 'invite count must be zero or more' using errcode = '22023';
  end if;

  insert into public.invite_allowances (user_id, remaining, granted_total)
  values (p_user_id, p_count, p_count)
  on conflict (user_id) do update
     set remaining = public.invite_allowances.remaining + excluded.remaining,
         granted_total = public.invite_allowances.granted_total + excluded.granted_total,
         updated_at = now()
  returning public.invite_allowances.remaining into v_remaining;

  return v_remaining;
end;
$$;

/**
 * Makes one invite link for the caller and returns its code. Free: the allowance is spent when the
 * link is accepted, not when it is made, so an unused link never costs the inviter an invite.
 */
create or replace function public.suly_create_invite(p_note text default null)
returns table (code text, created_at timestamptz)
language plpgsql
volatile
security definer
-- `extensions` is on the path because pgcrypto lives in its own schema on this project, and
-- gen_random_bytes is what makes a code unguessable rather than merely unique.
set search_path = pg_catalog, public, extensions
as $$
declare
  v_user uuid := auth.uid();
  -- No look-alike characters (no 0/O, 1/I), so a code can be read out loud and typed back.
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_code text;
  v_try integer := 0;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  loop
    v_try := v_try + 1;
    v_bytes := gen_random_bytes(10);
    select string_agg(substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1), '')
      into v_code
      from generate_series(0, 9) as i;

    begin
      return query
        insert into public.invites as inv (inviter_id, code, note)
        values (v_user, v_code, nullif(btrim(coalesce(p_note, '')), ''))
        returning inv.code, inv.created_at;
      return;
    exception when unique_violation then
      if v_try >= 5 then
        raise exception 'could not allocate an invite code' using errcode = '23505';
      end if;
    end;
  end loop;
end;
$$;

/**
 * Accepts one invite for the signed-in caller.
 *
 * The caller is the joiner: `auth.uid()` decides who is joining, so a link cannot be accepted on
 * somebody else's behalf. A code is single-use, a person joins once in their life, an inviter cannot
 * accept their own link, and the inviter must still have an invite left. Nothing about the inviter
 * is returned: the invitee learns only whether their own join worked.
 */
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

  return query select true, false, 'joined'::text;
end;
$$;

/** The caller's own allowance: how many are left, how many were given, how many joined, how many
 *  joins they have not looked at yet. Nothing about anybody else. */
create or replace function public.suly_invite_allowance_self()
returns table (
  invites_left integer,
  granted_total integer,
  accepted_total integer,
  unseen_total integer
)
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
    select
      coalesce((select a.remaining from public.invite_allowances a where a.user_id = v_user), 0),
      coalesce((select a.granted_total from public.invite_allowances a where a.user_id = v_user), 0),
      (select count(*)::integer from public.invite_joins j where j.inviter_id = v_user),
      (select count(*)::integer from public.invite_joins j where j.inviter_id = v_user and j.seen_at is null);
end;
$$;

/** The caller's own links and who joined through them. Scoped to inviter_id = auth.uid(), so an
 *  invitee reading this sees only their own (empty) list, never the person who invited them. */
create or replace function public.suly_invites_self()
returns table (
  invite_id uuid,
  code text,
  note text,
  created_at timestamptz,
  accepted_at timestamptz,
  joined_name text,
  joined_email text,
  joined_at timestamptz,
  seen_at timestamptz
)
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
    select
      i.id,
      i.code,
      i.note,
      i.created_at,
      i.accepted_at,
      j.joiner_name,
      j.joiner_email,
      j.joined_at,
      j.seen_at
    from public.invites i
    left join public.invite_joins j on j.invite_id = i.id
    where i.inviter_id = v_user
    order by coalesce(j.joined_at, i.created_at) desc
    limit 100;
end;
$$;

/** Marks every unseen join on the caller's own links as seen, and answers how many that was. */
create or replace function public.suly_mark_invites_seen()
returns integer
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
  v_count integer;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  update public.invite_joins j
     set seen_at = now()
   where j.inviter_id = v_user
     and j.seen_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.suly_grant_invites(uuid, integer) from public;
grant execute on function public.suly_grant_invites(uuid, integer) to service_role;

revoke all on function public.suly_create_invite(text) from public;
grant execute on function public.suly_create_invite(text) to authenticated, service_role;

revoke all on function public.suly_accept_invite(text) from public;
grant execute on function public.suly_accept_invite(text) to authenticated, service_role;

revoke all on function public.suly_invite_allowance_self() from public;
grant execute on function public.suly_invite_allowance_self() to authenticated, service_role;

revoke all on function public.suly_invites_self() from public;
grant execute on function public.suly_invites_self() to authenticated, service_role;

revoke all on function public.suly_mark_invites_seen() from public;
grant execute on function public.suly_mark_invites_seen() to authenticated, service_role;

commit;
