-- The copy link is good for seven days, not for one.
--
-- public.suly_vault_issue_handoff is the owner-only link that lets him read a stored value from a
-- browser without the agent ever holding it: preview shows the label and the expiry and never the
-- value, open redeems it once and returns the value to whoever holds the token. It was written with a
-- default of sixty minutes and a hard ceiling of one day, so "send me the value" could never mean the
-- week it is supposed to mean.
--
-- This changes two numbers and nothing else:
--   default p_ttl_minutes   60  -> 10080 (seven days)
--   ceiling in the clamp   1440 -> 10080
-- The floor of five minutes, the owner check, the 32-byte token, the single open, the expiry of any
-- earlier unopened link for the same secret, and the grants are all unchanged.
--
-- What happens to links that are already open when the ceiling changes: nothing. expires_at is
-- computed once, at issue time, and stored on the row. This migration does not touch existing rows, so
-- a link issued before it keeps the expiry it was issued with - at most one day - and is not
-- extended. Only links issued after it can be seven days. That is the safe direction: no capability
-- that already exists gets longer, and the next link he asks for gets the full week.
--
-- Not changed here, deliberately: suly_service_vault_issue_link and the permission links keep their
-- one-day ceiling (supabase/functions/_shared/user_vault.ts, VAULT_LINK_TTL max 1440, and the
-- `v_ttl > 1440` checks in 20261209170000 and 20261209173000). Those are the links he uses to put a
-- value in, not to read one out, and a seven-day deposit link is a different decision from a
-- seven-day read link. If he wants that too, it is a separate change with its own reasoning.
--
-- Rollback: supabase/rollbacks/20261215122000_vault_link_seven_days_rollback.sql

begin;

create or replace function public.suly_vault_issue_handoff(p_slot_key text, p_ttl_minutes integer default 10080)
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
  v_ttl integer := greatest(5, least(coalesce(p_ttl_minutes, 10080), 10080));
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
