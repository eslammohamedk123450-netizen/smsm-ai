-- Minting is free but not unlimited: the balance is what caps it.
--
-- Acceptance is still the moment an invite is spent, but a link that can never be accepted is worse
-- than no link: the stranger only finds out on the page. So creating refuses in two cases, in words,
-- before anybody is sent anything:
--   * nothing left to spend at all                      -> 'no_invites'
--   * every invite left is already sitting in an open link -> 'all_links_open'
-- An accepted or revoked link stops counting as open the moment it changes, so a slot comes back
-- immediately, and a link whose owner has spent their balance simply cannot be accepted.

begin;

/** How much of this person's balance is free to promise, and how much is already promised. */
create or replace function public.suly_invite_capacity(p_user_id uuid)
returns table (invites_left integer, open_links integer)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  if p_user_id is null then
    raise exception 'user required' using errcode = '22023';
  end if;

  return query
    select
      coalesce((select a.remaining from public.invite_allowances a where a.user_id = p_user_id), 0),
      (select count(*)::integer
         from public.invites i
        where i.inviter_id = p_user_id
          and i.accepted_at is null
          and i.revoked_at is null
          and (i.expires_at is null or i.expires_at > now()));
end;
$$;

revoke all on function public.suly_invite_capacity(uuid) from public;
grant execute on function public.suly_invite_capacity(uuid) to service_role;

-- The row types change, and PostgreSQL will not alter them in place.
drop function if exists public.suly_create_invite(text);
drop function if exists public.suly_create_invite_for(uuid, text);

/**
 * Makes one invite link for the signed-in caller, if the balance can carry it.
 * `reason` is 'created', 'no_invites' or 'all_links_open'; on a refusal `code` is null.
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
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_code text;
  v_try integer := 0;
  v_left integer;
  v_open integer;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select c.invites_left, c.open_links into v_left, v_open from public.suly_invite_capacity(v_user) c;

  if v_left <= 0 then
    return query select null::text, null::timestamptz, 'no_invites'::text, v_left, v_open;
    return;
  end if;
  if v_open >= v_left then
    return query select null::text, null::timestamptz, 'all_links_open'::text, v_left, v_open;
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
        insert into public.invites as inv (inviter_id, code, note)
        values (v_user, v_code, nullif(btrim(coalesce(p_note, '')), ''))
        returning inv.code, inv.created_at, 'created'::text, v_left, v_open + 1;
      return;
    exception when unique_violation then
      if v_try >= 5 then
        raise exception 'could not allocate an invite code' using errcode = '23505';
      end if;
    end;
  end loop;
end;
$$;

/** The same cap for a server acting for a signed-in person. */
create or replace function public.suly_create_invite_for(p_user_id uuid, p_note text default null)
returns table (code text, created_at timestamptz, reason text, invites_left integer, open_links integer)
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
  v_open integer;
begin
  if p_user_id is null then
    raise exception 'user required' using errcode = '22023';
  end if;

  select c.invites_left, c.open_links into v_left, v_open from public.suly_invite_capacity(p_user_id) c;

  if v_left <= 0 then
    return query select null::text, null::timestamptz, 'no_invites'::text, v_left, v_open;
    return;
  end if;
  if v_open >= v_left then
    return query select null::text, null::timestamptz, 'all_links_open'::text, v_left, v_open;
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
        insert into public.invites as inv (inviter_id, code, note)
        values (p_user_id, v_code, nullif(btrim(coalesce(p_note, '')), ''))
        returning inv.code, inv.created_at, 'created'::text, v_left, v_open + 1;
      return;
    exception when unique_violation then
      if v_try >= 5 then
        raise exception 'could not allocate an invite code' using errcode = '23505';
      end if;
    end;
  end loop;
end;
$$;

revoke all on function public.suly_create_invite(text) from public;
grant execute on function public.suly_create_invite(text) to authenticated, service_role;

revoke all on function public.suly_create_invite_for(uuid, text) from public;
grant execute on function public.suly_create_invite_for(uuid, text) to service_role;

commit;
