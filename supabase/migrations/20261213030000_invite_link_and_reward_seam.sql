-- Invite and earn (دعوة واكسب), the part that has to be true before money exists.
--
-- The product today is invite-only and free: an invite is the only door into an account, and it
-- costs the inviter nothing. What this migration adds is the shape that a reward can be attached to
-- later, without a currency, a balance or a ledger existing yet:
--
--   1. ONE LINK PER PERSON. Until now every tap made a new single-use code, so "my link" was a
--      different string every time and a link that somebody kept in a chat died the moment it was
--      used. A person now has one link, made the first time it is needed and then reused, and the
--      allowance is what caps how many people can come in through it. That is the shape an earn
--      programme needs: one link, many joins, one counter that pays.
--
--   2. THE JOIN IS STILL THE ONE MOMENT. Accepting a link spends one invite from the inviter's
--      allowance and writes the join row the inviter reads. Nothing else in the product can move
--      that counter.
--
--   3. THE REWARD SEAM. `suly_invite_reward_on_join` is called from `suly_accept_invite` exactly
--      once per accepted invite and does nothing today. When Solina becomes paid, that function
--      body is the only code that has to change: it receives the inviter, the joiner and the
--      invite, and it is the single place a reward can be written. No amount, unit or currency is
--      invented here.
--
--   4. A NEW MEMBER CAN INVITE. A person admitted by an invite is given `invite_settings.default_grant`
--      invites of their own, so the tree is not one level deep. The number lives in one row; setting
--      it to 0 turns the growth off without touching code.

begin;

/** The one growth knob: how many invites a person gets when they are admitted. */
create table if not exists public.invite_settings (
  id boolean primary key default true,
  default_grant integer not null default 3 check (default_grant >= 0 and default_grant <= 100),
  updated_at timestamptz not null default now(),
  constraint invite_settings_single_row check (id)
);

comment on table public.invite_settings is
  'One row. default_grant is how many invites a newly admitted person may hand out. Set it to 0 to stop the tree growing.';

insert into public.invite_settings (id) values (true) on conflict (id) do nothing;

alter table public.invite_settings enable row level security;
revoke all on table public.invite_settings from public, anon, authenticated;

/** A link can now be used more than once; this counts the people who came through it. */
alter table public.invites add column if not exists accept_count integer not null default 0;

comment on column public.invites.accept_count is
  'How many people were admitted through this link. Each acceptance spends one invite from the owner''s allowance.';

-- A single-use code no longer exists as a rule: the same link is meant to be handed out again.
drop index if exists public.invites_accepted_once;

-- Several people can now join through the same link, so a join row per link is no longer unique.
alter table public.invite_joins drop constraint if exists invite_joins_invite_id_key;
create index if not exists invite_joins_invite_idx on public.invite_joins (invite_id);

/**
 * THE REWARD SEAM.
 *
 * Called by `suly_accept_invite` once, immediately after a person is admitted through an invite.
 * It writes nothing today, on purpose: there is no currency, no balance and no ledger in the product
 * until Solina becomes paid. When it does, this body is the only code that changes - insert the
 * accrual for p_inviter here (or call whatever pays it), and the invitee's account is already
 * attached to the right inviter because that is the row this function is handed.
 *
 * Rules this function is expected to keep when it stops being empty:
 *   - it is called inside the acceptance transaction, so it must never raise on a normal join;
 *   - it is handed p_inviter, p_joiner and p_invite, which is everything a ledger row needs;
 *   - one call is one accepted invite, and one accepted invite is one reward.
 */
create or replace function public.suly_invite_reward_on_join(
  p_inviter uuid,
  p_joiner uuid,
  p_invite uuid
)
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
begin
  -- Nothing is owed while the product is free. See the comment above for what belongs here.
  return;
end;
$$;

revoke all on function public.suly_invite_reward_on_join(uuid, uuid, uuid) from public;
grant execute on function public.suly_invite_reward_on_join(uuid, uuid, uuid) to service_role;

/** Whether a reward exists to be shown at all. False today, so no screen promises one. */
create or replace function public.suly_invite_reward_self()
returns table (enabled boolean, joins integer)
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
    select false,
           (select count(*)::integer from public.invite_joins j where j.inviter_id = v_user);
end;
$$;

revoke all on function public.suly_invite_reward_self() from public;
grant execute on function public.suly_invite_reward_self() to authenticated, service_role;

/**
 * The link a person hands out: theirs, one, made the first time it is asked for and then reused.
 * Returns the code that already exists if there is one; makes one only when there is none and the
 * person has an invite to spend. `reason` is 'existing', 'created' or 'no_invites'.
 */
create or replace function public.suly_my_invite_link()
returns table (code text, created_at timestamptz, reason text, invites_left integer)
language plpgsql
volatile
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return query select * from public.suly_my_invite_link_for(v_user);
end;
$$;

/** The same, for a server acting for a signed-in person (the assistant in chat and in the bot). */
create or replace function public.suly_my_invite_link_for(p_user_id uuid)
returns table (code text, created_at timestamptz, reason text, invites_left integer)
language plpgsql
volatile
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_code text;
  v_try integer := 0;
  v_left integer;
  v_existing public.invites;
begin
  if p_user_id is null then
    raise exception 'user required' using errcode = '22023';
  end if;

  select * into v_existing
    from public.invites i
   where i.inviter_id = p_user_id
     and i.revoked_at is null
   order by i.created_at
   limit 1;

  select coalesce((select a.remaining from public.invite_allowances a where a.user_id = p_user_id), 0)
    into v_left;

  if v_existing.id is not null then
    return query select v_existing.code, v_existing.created_at, 'existing'::text, v_left;
    return;
  end if;

  if v_left <= 0 then
    return query select null::text, null::timestamptz, 'no_invites'::text, v_left;
    return;
  end if;

  loop
    v_try := v_try + 1;
    v_bytes := gen_random_bytes(10);
    select string_agg(substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1), '')
      into v_code
      from generate_series(0, 9) as i;

    begin
      return query
        insert into public.invites as inv (inviter_id, code)
        values (p_user_id, v_code)
        returning inv.code, inv.created_at, 'created'::text, v_left;
      return;
    exception when unique_violation then
      if v_try >= 5 then
        raise exception 'could not allocate an invite code' using errcode = '23505';
      end if;
    end;
  end loop;
end;
$$;

revoke all on function public.suly_my_invite_link() from public;
grant execute on function public.suly_my_invite_link() to authenticated, service_role;

revoke all on function public.suly_my_invite_link_for(uuid) from public;
grant execute on function public.suly_my_invite_link_for(uuid) to service_role;

/**
 * Accepts a link for the signed-in caller.
 *
 * The caller is the joiner: `auth.uid()` decides who is joining, so a link cannot be accepted on
 * somebody else's behalf. A person joins once in their life, an inviter cannot accept their own
 * link, and the inviter must still have an invite left. The link itself may be used by anybody the
 * inviter sends it to, as many times as their allowance carries. Nothing about the inviter is
 * returned: the invitee learns only whether their own join worked.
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
  v_grant integer;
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

  -- The link keeps its first acceptance and counts the rest.
  update public.invites i
     set accepted_at = coalesce(i.accepted_at, now()),
         accepted_by = coalesce(i.accepted_by, v_joiner),
         accept_count = i.accept_count + 1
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

  -- A member who came in through a link can hand the link on: one allowance row, granted once.
  select s.default_grant into v_grant from public.invite_settings s where s.id = true;
  if coalesce(v_grant, 0) > 0
     and not exists (select 1 from public.invite_allowances a where a.user_id = v_joiner) then
    perform public.suly_grant_invites(v_joiner, v_grant);
  end if;

  -- THE REWARD SEAM: the one call a paid reward attaches to. See suly_invite_reward_on_join.
  perform public.suly_invite_reward_on_join(v_invite.inviter_id, v_joiner, v_invite.id);

  return query select true, false, 'joined'::text;
end;
$$;

revoke all on function public.suly_accept_invite(text) from public;
grant execute on function public.suly_accept_invite(text) to authenticated, service_role;

/**
 * The old name for making a link, kept so a page that has not been updated yet still works: it now
 * answers the caller's one link instead of minting a new code on every tap. The row shape is the one
 * the current site reads.
 */
create or replace function public.suly_create_invite(p_note text default null)
returns table (code text, created_at timestamptz, reason text, invites_left integer, open_links integer)
language plpgsql
volatile
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_user uuid := auth.uid();
  v_row record;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select * into v_row from public.suly_my_invite_link_for(v_user);

  if p_note is not null and v_row.code is not null then
    update public.invites i
       set note = nullif(btrim(p_note), '')
     where i.inviter_id = v_user
       and i.code = v_row.code
       and i.revoked_at is null;
  end if;

  return query select v_row.code, v_row.created_at, v_row.reason, v_row.invites_left,
    (select count(*)::integer from public.invites i where i.inviter_id = v_user and i.revoked_at is null);
end;
$$;

revoke all on function public.suly_create_invite(text) from public;
grant execute on function public.suly_create_invite(text) to authenticated, service_role;

/** The server-side twin of the old create: the link for a person the server is acting for. */
create or replace function public.suly_create_invite_for(p_user_id uuid, p_note text default null)
returns table (code text, created_at timestamptz, reason text, invites_left integer, open_links integer)
language plpgsql
volatile
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_row record;
begin
  if p_user_id is null then
    raise exception 'user required' using errcode = '22023';
  end if;

  select * into v_row from public.suly_my_invite_link_for(p_user_id);

  if p_note is not null and v_row.code is not null then
    update public.invites i
       set note = nullif(btrim(p_note), '')
     where i.inviter_id = p_user_id
       and i.code = v_row.code
       and i.revoked_at is null;
  end if;

  return query select v_row.code, v_row.created_at, v_row.reason, v_row.invites_left,
    (select count(*)::integer from public.invites i where i.inviter_id = p_user_id and i.revoked_at is null);
end;
$$;

revoke all on function public.suly_create_invite_for(uuid, text) from public;
grant execute on function public.suly_create_invite_for(uuid, text) to service_role;

/**
 * The caller's link and the people who came in through it. The link is one row with no joiner; each
 * person is one row carrying the same code. Scoped to inviter_id = auth.uid(), so an invitee reading
 * this sees only their own list, never the person who invited them.
 */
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
      i.id, i.code, i.note, i.created_at, i.accepted_at,
      j.joiner_name, j.joiner_email, j.joined_at, j.seen_at
    from public.invites i
    left join public.invite_joins j on j.invite_id = i.id
    where i.inviter_id = v_user
      and i.revoked_at is null
    order by coalesce(j.joined_at, i.created_at) desc
    limit 200;
end;
$$;

revoke all on function public.suly_invites_self() from public;
grant execute on function public.suly_invites_self() to authenticated, service_role;

/**
 * Everything the assistant needs to answer about invites in one call: the person's link, what is
 * left, who joined. It makes the link if the person has none and can carry one, so the assistant
 * never has to say "you have no link" to somebody who could invite.
 */
create or replace function public.suly_invite_context_for(p_user_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_link record;
  v_state record;
  v_names text;
begin
  if p_user_id is null then
    raise exception 'user required' using errcode = '22023';
  end if;

  select * into v_link from public.suly_my_invite_link_for(p_user_id);
  select * into v_state from public.suly_invite_state_for(p_user_id);

  select string_agg(name, '، ' order by joined_at desc)
    into v_names
    from (
      select coalesce(nullif(btrim(coalesce(j.joiner_name, '')), ''), 'حساب جديد') as name, j.joined_at
        from public.invite_joins j
       where j.inviter_id = p_user_id
       order by j.joined_at desc
       limit 5
    ) recent;

  return jsonb_build_object(
    'code', v_link.code,
    'link_created_at', v_link.created_at,
    'reason', v_link.reason,
    'invites_left', coalesce(v_state.invites_left, 0),
    'granted_total', coalesce(v_state.granted_total, 0),
    'accepted_total', coalesce(v_state.accepted_total, 0),
    'unseen_total', coalesce(v_state.unseen_total, 0),
    'recent_joins', coalesce(v_names, ''),
    'reward_enabled', false
  );
end;
$$;

revoke all on function public.suly_invite_context_for(uuid) from public;
grant execute on function public.suly_invite_context_for(uuid) to service_role;

-- The founder is the root of the tree, and there is nobody above him to hand him a first allowance.
-- He gets the same default every admitted member gets, once, so the feature is usable on day one.
insert into public.invite_allowances (user_id, remaining, granted_total)
select p.id, s.default_grant, s.default_grant
  from public.suly_profiles p, public.invite_settings s
 where p.id = 'f980820b-f59d-453c-9df8-2b9afc695c74'
   and s.id = true
   and s.default_grant > 0
on conflict (user_id) do nothing;

commit;
