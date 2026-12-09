-- The same invite, for a server that is acting for a signed-in person.
--
-- The assistant answers inside a conversation that runs on the server: the web chat and the bot both
-- hold the person's identity in code, not in a PostgREST session, so `auth.uid()` is empty there and
-- the authenticated functions above cannot be called. These three are the server-side mirror of the
-- same three reads and the same one write, and they are service-role only: no client can name
-- somebody else's id, and a stolen session cannot raise its own allowance.
--
-- The rules are the caller's, unchanged: a link costs nothing, acceptance spends one, a code is
-- single-use, and the allowance never goes below zero.

begin;

/** The balance and the join count for one person, for the server to say out loud in a conversation. */
create or replace function public.suly_invite_state_for(p_user_id uuid)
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
begin
  if p_user_id is null then
    raise exception 'user required' using errcode = '22023';
  end if;

  return query
    select
      coalesce((select a.remaining from public.invite_allowances a where a.user_id = p_user_id), 0),
      coalesce((select a.granted_total from public.invite_allowances a where a.user_id = p_user_id), 0),
      (select count(*)::integer from public.invite_joins j where j.inviter_id = p_user_id),
      (select count(*)::integer from public.invite_joins j where j.inviter_id = p_user_id and j.seen_at is null);
end;
$$;

/** Makes one link for the person the server is acting for. Free, exactly like the signed-in version. */
create or replace function public.suly_create_invite_for(p_user_id uuid, p_note text default null)
returns table (code text, created_at timestamptz)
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
begin
  if p_user_id is null then
    raise exception 'user required' using errcode = '22023';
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

/** Who joined through this person's links, so the server can say a name instead of a number. */
create or replace function public.suly_invite_joins_for(p_user_id uuid)
returns table (joined_name text, joined_email text, joined_at timestamptz, seen_at timestamptz)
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
    select j.joiner_name, j.joiner_email, j.joined_at, j.seen_at
      from public.invite_joins j
     where j.inviter_id = p_user_id
     order by j.joined_at desc
     limit 50;
end;
$$;

/** Clears the unseen flag once the person has actually been told. */
create or replace function public.suly_mark_invites_seen_for(p_user_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  v_count integer;
begin
  if p_user_id is null then
    raise exception 'user required' using errcode = '22023';
  end if;

  update public.invite_joins j
     set seen_at = now()
   where j.inviter_id = p_user_id
     and j.seen_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.suly_invite_state_for(uuid) from public;
grant execute on function public.suly_invite_state_for(uuid) to service_role;

revoke all on function public.suly_create_invite_for(uuid, text) from public;
grant execute on function public.suly_create_invite_for(uuid, text) to service_role;

revoke all on function public.suly_invite_joins_for(uuid) from public;
grant execute on function public.suly_invite_joins_for(uuid) to service_role;

revoke all on function public.suly_mark_invites_seen_for(uuid) from public;
grant execute on function public.suly_mark_invites_seen_for(uuid) to service_role;

commit;
