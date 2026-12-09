-- A revoked link is dead: it must not sit in the inviter's list looking like one he can still send.
-- The row stays (it is the record that the link existed and was withdrawn); the list just stops
-- offering it.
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
    limit 100;
end;
$$;

revoke all on function public.suly_invites_self() from public;
grant execute on function public.suly_invites_self() to authenticated, service_role;
