-- Adoption is the grant.
--
-- A person adopts a key by choosing the slot, the actions it may be used for and a ceiling. That
-- choice is the permission; making them approve the same thing again on a second screen contradicts
-- the screen they just used. Until now adoption wrote only the entry, and the use function requires
-- an active row in user_vault_grants, so every adopted key was unspendable and the tools quietly
-- fell back to the platform key.
--
-- The grant written here is exactly the adopted scope and nothing wider: one row per action the
-- person allowed, no wildcard, no default-open, ceiling equal to the entry's own ceiling. A deposit
-- arriving is still not a grant; only the adoption insert that creates the entry is.

create or replace function public.suly_vault_grant_adopted_actions(
  p_user_id uuid,
  p_slot_key text,
  p_actions text[],
  p_uses_limit integer
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_action text;
  v_written integer := 0;
begin
  if p_user_id is null or coalesce(btrim(p_slot_key), '') = '' then
    return 0;
  end if;
  foreach v_action in array coalesce(p_actions, array[]::text[]) loop
    v_action := lower(btrim(v_action));
    continue when v_action = '';
    if exists (
      select 1 from public.user_vault_grants g
      where g.user_id = p_user_id
        and g.slot_key = lower(btrim(p_slot_key))
        and g.action_key = v_action
        and g.status = 'active'
    ) then
      continue;
    end if;
    insert into public.user_vault_grants
      (user_id, slot_key, action_key, scope, uses_limit, uses_count, status)
    values
      (p_user_id, lower(btrim(p_slot_key)), v_action, 'always',
       greatest(1, least(coalesce(p_uses_limit, 1), 100000)), 0, 'active');
    v_written := v_written + 1;
  end loop;
  return v_written;
end;
$$;

revoke all on function public.suly_vault_grant_adopted_actions(uuid, text, text[], integer) from public, anon, authenticated;
grant execute on function public.suly_vault_grant_adopted_actions(uuid, text, text[], integer) to service_role;

create or replace function public.suly_vault_entries_adoption_grants()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  perform public.suly_vault_grant_adopted_actions(new.user_id, new.slot_key, new.allowed_actions, new.max_uses);
  return null;
end;
$$;

drop trigger if exists trg_user_vault_entries_adoption_grants on public.user_vault_entries;
create trigger trg_user_vault_entries_adoption_grants
  after insert on public.user_vault_entries
  for each row execute function public.suly_vault_entries_adoption_grants();

-- Keys adopted before this existed chose the same scope at the same screen, so they get the grant
-- their adoption asked for. Nothing is granted here that the entry does not already allow.
do $$
declare
  v_entry record;
begin
  for v_entry in select user_id, slot_key, allowed_actions, max_uses from public.user_vault_entries loop
    perform public.suly_vault_grant_adopted_actions(v_entry.user_id, v_entry.slot_key, v_entry.allowed_actions, v_entry.max_uses);
  end loop;
end;
$$;
