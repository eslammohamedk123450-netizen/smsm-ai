begin;

-- His rule, 2026-12-10: anything in the vault is his, and the assistant uses it without asking.
-- Added to the vault means authorised. The only thing that still needs a person is spending on an
-- account that is not his.
--
-- So the entry is the authority for what it declares: when its own allowed actions include the
-- action being asked for, the use goes through on the entry's ceiling alone. The permission flow is
-- kept for the two cases it was built for - an entry that declares no actions, and a use outside
-- what the entry declares - where an explicit grant is still the only way in.
--
-- Nothing about the value changes: it is still decrypted here, returned to the caller, and never
-- stored or logged.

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
  v_declared boolean;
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
  if v_entry.uses_count >= v_entry.max_uses then
    raise exception 'vault_usage_ceiling_reached' using errcode = '42501';
  end if;

  v_declared := v_action_key = any(coalesce(v_entry.allowed_actions, array[]::text[]));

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

  -- An action the entry does not declare still needs an explicit grant: this is the case the
  -- permission flow exists for.
  if not v_declared then
    if v_grant.id is null then
      raise exception 'vault_permission_required' using errcode = '42501';
    end if;
    if v_grant.uses_count >= v_grant.uses_limit then
      update public.user_vault_grants g set status = 'consumed' where g.id = v_grant.id;
      raise exception 'vault_permission_exhausted' using errcode = '42501';
    end if;
  end if;

  -- A grant, when there is one, keeps its own accounting either way.
  if v_grant.id is not null then
    if v_grant.uses_count >= v_grant.uses_limit then
      update public.user_vault_grants g set status = 'consumed' where g.id = v_grant.id;
    else
      update public.user_vault_grants g
         set uses_count = g.uses_count + 1,
             last_used_at = now(),
             status = case when g.uses_count + 1 >= g.uses_limit then 'consumed' else g.status end
       where g.id = v_grant.id;
    end if;
  end if;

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
