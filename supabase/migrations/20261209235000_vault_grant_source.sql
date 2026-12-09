-- Where a grant came from, so the vault screen can say who gave it.
--
-- A grant is either the person's own adoption choice (request_id null) or their answer to an agent's
-- permission request (request_id set). The screen shows which, per slot, next to the revoke control.

drop function if exists public.suly_vault_list_grants_self();
create function public.suly_vault_list_grants_self()
returns table (
  grant_id uuid,
  slot_key text,
  label text,
  action_key text,
  scope text,
  uses_count integer,
  uses_limit integer,
  effective_status text,
  granted_via text,
  created_at timestamptz,
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz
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
    select g.id, g.slot_key, coalesce(e.label, g.slot_key), g.action_key, g.scope,
           g.uses_count, g.uses_limit,
           case
             when g.status = 'revoked' then 'revoked'
             when g.status = 'active' and g.expires_at is not null and g.expires_at <= now() then 'expired'
             when g.status = 'active' and g.uses_count >= g.uses_limit then 'consumed'
             else g.status
           end,
           case when g.request_id is null then 'adoption' else 'approval' end,
           g.created_at, g.expires_at, g.last_used_at, g.revoked_at
    from public.user_vault_grants g
    left join public.user_vault_entries e
      on e.user_id = g.user_id and e.slot_key = g.slot_key
    where g.user_id = v_user
    order by g.created_at desc;
end;
$$;

revoke all on function public.suly_vault_list_grants_self() from public, anon, authenticated;
grant execute on function public.suly_vault_list_grants_self() to authenticated;

drop function if exists public.suly_service_vault_list_grants(uuid);
create function public.suly_service_vault_list_grants(p_user_id uuid)
returns table (
  grant_id uuid,
  slot_key text,
  label text,
  action_key text,
  scope text,
  uses_count integer,
  uses_limit integer,
  effective_status text,
  granted_via text,
  created_at timestamptz,
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  return query
    select g.id, g.slot_key, coalesce(e.label, g.slot_key), g.action_key, g.scope,
           g.uses_count, g.uses_limit,
           case
             when g.status = 'revoked' then 'revoked'
             when g.status = 'active' and g.expires_at is not null and g.expires_at <= now() then 'expired'
             when g.status = 'active' and g.uses_count >= g.uses_limit then 'consumed'
             else g.status
           end,
           case when g.request_id is null then 'adoption' else 'approval' end,
           g.created_at, g.expires_at, g.last_used_at, g.revoked_at
    from public.user_vault_grants g
    left join public.user_vault_entries e
      on e.user_id = g.user_id and e.slot_key = g.slot_key
    where g.user_id = p_user_id
    order by g.created_at desc;
end;
$$;

revoke all on function public.suly_service_vault_list_grants(uuid) from public, anon, authenticated;
grant execute on function public.suly_service_vault_list_grants(uuid) to service_role;
