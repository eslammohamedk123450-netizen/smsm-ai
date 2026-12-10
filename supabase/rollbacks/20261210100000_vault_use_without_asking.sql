begin;

-- Rollback of 20261210100000_vault_use_without_asking.sql: put the grant back as the gate.
-- Run this by hand if the change has to be undone; it is kept out of supabase/migrations so no
-- migration runner picks it up.

create or replace function public.suly_service_vault_use_secret(
  p_user_id uuid,
  p_slot_key text,
  p_action_key text
)
returns text
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'extensions', 'vault'
as $function$
declare
  v_slot_key text := lower(btrim(coalesce(p_slot_key, '')));
  v_action_key text := lower(btrim(coalesce(p_action_key, '')));
  v_entry public.user_vault_entries%rowtype;
  v_grant public.user_vault_grants%rowtype;
  v_value text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_user_id is null or v_slot_key = '' or v_action_key = '' then
    raise exception 'invalid vault use' using errcode = '22023';
  end if;

  select * into v_entry
  from public.user_vault_entries e
  where e.user_id = p_user_id
    and e.slot_key = v_slot_key
  for update;

  if v_entry.id is null then
    raise exception 'vault_secret_missing' using errcode = 'P0002';
  end if;
  if not (v_action_key = any(v_entry.allowed_actions)) then
    raise exception 'vault_action_not_permitted' using errcode = '42501';
  end if;
  if v_entry.uses_count >= v_entry.max_uses then
    raise exception 'vault_usage_ceiling_reached' using errcode = '42501';
  end if;

  select * into v_grant
  from public.user_vault_grants g
  where g.user_id = p_user_id
    and g.slot_key = v_slot_key
    and g.action_key = v_action_key
    and g.status = 'active'
    and (g.expires_at is null or g.expires_at > now())
  order by g.created_at desc
  limit 1
  for update;

  if v_grant.id is null then
    raise exception 'vault_permission_required' using errcode = '42501';
  end if;
  if v_grant.uses_count >= v_grant.uses_limit then
    update public.user_vault_grants g set status = 'consumed' where g.id = v_grant.id;
    raise exception 'vault_permission_exhausted' using errcode = '42501';
  end if;

  update public.user_vault_grants g
     set uses_count = g.uses_count + 1,
         last_used_at = now(),
         status = case when g.uses_count + 1 >= g.uses_limit then 'consumed' else g.status end
   where g.id = v_grant.id;

  update public.user_vault_entries e
     set uses_count = e.uses_count + 1,
         last_used_at = now()
   where e.id = v_entry.id;

  select d.decrypted_secret into v_value
  from vault.decrypted_secrets d
  where d.id = v_entry.vault_secret_id;

  if v_value is null then
    raise exception 'vault_secret_missing' using errcode = 'P0002';
  end if;

  return v_value;
end;
$function$;

commit;
