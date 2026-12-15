-- Rollback for 20261215122000_vault_link_seven_days.
--
-- Restores the one-day ceiling and the sixty-minute default. Links already issued keep the expiry they
-- were issued with; this does not shorten them either, for the same reason the change did not lengthen
-- them.

begin;

create or replace function public.suly_vault_issue_handoff(p_slot_key text, p_ttl_minutes integer default 60)
returns table (handoff_token text, expires_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_user uuid := auth.uid();
  v_slot text := lower(btrim(coalesce(p_slot_key, '')));
  v_entry public.user_vault_entries%rowtype;
  v_token text;
  v_expires timestamptz;
  v_ttl integer := greatest(5, least(coalesce(p_ttl_minutes, 60), 1440));
begin
  if v_user is null or coalesce(auth.role(), '') <> 'authenticated' then
    raise exception 'owner session required' using errcode = '42501';
  end if;

  select * into v_entry
  from public.user_vault_entries e
  where e.user_id = v_user and e.slot_key = v_slot;

  if not found or v_entry.vault_secret_id is null then
    raise exception 'secret_missing' using errcode = 'P0002';
  end if;

  update public.user_vault_handoffs h
     set expires_at = now()
   where h.user_id = v_user
     and h.vault_secret_id = v_entry.vault_secret_id
     and h.opened_at is null;

  v_token := encode(gen_random_bytes(32), 'hex');
  v_expires := now() + make_interval(mins => v_ttl);

  insert into public.user_vault_handoffs (user_id, token_hash, label, vault_secret_id, expires_at)
  values (v_user, encode(digest(v_token, 'sha256'), 'hex'), v_entry.label, v_entry.vault_secret_id, v_expires);

  return query select v_token, v_expires;
end;
$$;

revoke all on function public.suly_vault_issue_handoff(text, integer) from public, anon, authenticated, service_role;
grant execute on function public.suly_vault_issue_handoff(text, integer) to authenticated;

commit;
