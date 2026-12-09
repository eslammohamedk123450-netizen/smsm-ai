-- Being told and having looked are two different things, and a join must survive both.
--
-- `seen_at` is the app: the person opened the list and the joins were on screen. `told_at` is the
-- conversation: the assistant actually delivered the sentence. Keeping them apart means a message
-- that never landed leaves the join untold, so it is offered again instead of vanishing, and a
-- person who reads the list before the bot speaks still gets told.
--
-- Nothing here deletes a join. A join row lives as long as the invite does; only these two flags
-- move, and only forward.

begin;

alter table public.invite_joins
  add column if not exists told_at timestamptz;

comment on column public.invite_joins.told_at is
  'When the assistant delivered the "somebody joined" sentence to the inviter. NULL means he has not been told yet, whatever he may have read in the app.';

-- The two return shapes grow a column each, and PostgreSQL will not change a function's row type
-- in place: they are dropped and rebuilt here. Nothing else references them yet.
drop function if exists public.suly_invite_state_for(uuid);
drop function if exists public.suly_invite_joins_for(uuid);

/** The balance plus both counts: seen is the app, untold is the conversation. */
create or replace function public.suly_invite_state_for(p_user_id uuid)
returns table (
  invites_left integer,
  granted_total integer,
  accepted_total integer,
  unseen_total integer,
  untold_total integer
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
      (select count(*)::integer from public.invite_joins j where j.inviter_id = p_user_id and j.seen_at is null),
      (select count(*)::integer from public.invite_joins j where j.inviter_id = p_user_id and j.told_at is null);
end;
$$;

/** Who joined, with both flags, so the server can decide what to say and never say it twice. */
create or replace function public.suly_invite_joins_for(p_user_id uuid)
returns table (joined_name text, joined_email text, joined_at timestamptz, seen_at timestamptz, told_at timestamptz)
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
    select j.joiner_name, j.joiner_email, j.joined_at, j.seen_at, j.told_at
      from public.invite_joins j
     where j.inviter_id = p_user_id
     order by j.joined_at desc
     limit 50;
end;
$$;

/**
 * Records that the person was actually told, and only then. Call it after the message has been
 * delivered, never before: an untold join is the one that gets offered again.
 */
create or replace function public.suly_mark_invites_told_for(p_user_id uuid)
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
     set told_at = now()
   where j.inviter_id = p_user_id
     and j.told_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.suly_invite_state_for(uuid) from public;
grant execute on function public.suly_invite_state_for(uuid) to service_role;

revoke all on function public.suly_invite_joins_for(uuid) from public;
grant execute on function public.suly_invite_joins_for(uuid) to service_role;

revoke all on function public.suly_mark_invites_told_for(uuid) from public;
grant execute on function public.suly_mark_invites_told_for(uuid) to service_role;

commit;
