-- Deposits from outside, and the one credential hand-off.
--
-- Two things the owner asked for, and both are narrow on purpose.
--
-- 1. A write-only deposit role. An outside party can put a secret into a person's vault and can
--    do nothing else: no select on vault.secrets or vault.decrypted_secrets, no listing, no
--    update, no overwrite. What it deposits lands in a deposit inbox, not in the person's usable
--    vault: nothing an outside party writes becomes something the agent can spend until the owner
--    adopts it and gives it a scope. Every deposit records who sent it, the service and the
--    account.
--
-- 2. A one-time hand-off link, so a credential we generate (a deposit key) reaches the outside
--    party as a link they open once, instead of a value pasted into a chat. It reveals exactly one
--    named value, once, for 60 minutes, and the owner issues it deliberately.

begin;

-- ---------------------------------------------------------------------------
-- The role
-- ---------------------------------------------------------------------------

do $role$
begin
  if not exists (select 1 from pg_roles where rolname = 'suly_vault_depositor') then
    -- LOGIN but no password: the role cannot connect until an operator sets one, so creating it
    -- here grants nobody anything. NOINHERIT keeps it from picking up anything by membership.
    create role suly_vault_depositor login noinherit nosuperuser nocreatedb nocreaterole noreplication;
  end if;
end;
$role$;

revoke all on schema public from suly_vault_depositor;
grant usage on schema public to suly_vault_depositor;
alter role suly_vault_depositor set search_path = public;

-- ---------------------------------------------------------------------------
-- Parties: who may deposit, into whose vault
-- ---------------------------------------------------------------------------

create table if not exists public.user_vault_deposit_parties (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null,
  party_key_hash text not null unique,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  deposit_count integer not null default 0,
  max_deposits integer not null default 100,
  constraint user_vault_deposit_parties_label check (length(btrim(label)) between 2 and 80)
);

comment on table public.user_vault_deposit_parties is
  'One row per outside party allowed to deposit into one person''s vault. Only the SHA-256 hash of the deposit key is stored; the key itself is shown once, at issue.';

create index if not exists idx_user_vault_deposit_parties_user
  on public.user_vault_deposit_parties (user_id, created_at desc);

alter table public.user_vault_deposit_parties enable row level security;
revoke all on table public.user_vault_deposit_parties from public, anon, authenticated, service_role;

create table if not exists public.user_vault_deposits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  party_id uuid not null references public.user_vault_deposit_parties(id) on delete cascade,
  service text not null,
  account text not null,
  note text,
  vault_secret_id uuid not null,
  value_length integer not null,
  created_at timestamptz not null default now(),
  adopted_entry_id uuid,
  discarded_at timestamptz,
  constraint user_vault_deposits_service check (length(btrim(service)) between 1 and 80),
  constraint user_vault_deposits_account check (length(btrim(account)) between 1 and 200)
);

comment on table public.user_vault_deposits is
  'What an outside party sent, and nothing of the value itself: no plaintext, no ciphertext, no hash of the value. Only its length, so the owner can tell a truncated paste from a real key.';

create index if not exists idx_user_vault_deposits_user
  on public.user_vault_deposits (user_id, created_at desc);

alter table public.user_vault_deposits enable row level security;
revoke all on table public.user_vault_deposits from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Issuing a party key (owner only)
-- ---------------------------------------------------------------------------

-- Issuing a party key also puts it beyond reach: the key is written into the owner's vault under a
-- slot the agent can never be granted, and handed over as a one-time link instead of a value. The
-- key is therefore never in the app, in a chat, or in a log - only in the link and in the vault.
create or replace function public.suly_vault_issue_deposit_party(p_label text, p_max_deposits integer default 100)
returns table (party_id uuid, handoff_token text, handoff_expires_at timestamptz, max_deposits integer)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, vault
as $$
declare
  v_user uuid := auth.uid();
  v_label text := btrim(coalesce(p_label, ''));
  v_key text;
  v_id uuid;
  v_max integer := greatest(1, least(coalesce(p_max_deposits, 100), 1000));
  v_slot text;
  v_secret_id uuid;
  v_token text;
  v_expires timestamptz;
begin
  if v_user is null or coalesce(auth.role(), '') <> 'authenticated' then
    raise exception 'owner session required' using errcode = '42501';
  end if;
  if length(v_label) < 2 then
    raise exception 'a party needs a name' using errcode = '22023';
  end if;

  v_key := encode(gen_random_bytes(32), 'hex');
  v_id := gen_random_uuid();

  insert into public.user_vault_deposit_parties (id, user_id, label, party_key_hash, max_deposits)
  values (v_id, v_user, v_label, encode(digest(v_key, 'sha256'), 'hex'), v_max);

  -- The key lives in the vault with no entry pointing at it: there is no slot, no allowed action and
  -- no ceiling that could ever make it usable by the agent, and it is reachable only through the
  -- one-time hand-off link below.
  v_slot := 'deposit_key_' || replace(v_id::text, '-', '');
  v_secret_id := vault.create_secret(
    v_key,
    'user-vault-' || v_slot,
    'deposit credential for ' || v_label || '; hand-off only'
  );

  v_token := encode(gen_random_bytes(32), 'hex');
  v_expires := now() + interval '60 minutes';
  insert into public.user_vault_handoffs (user_id, token_hash, label, vault_secret_id, expires_at)
  values (v_user, encode(digest(v_token, 'sha256'), 'hex'), 'مفتاح إيداع — ' || v_label, v_secret_id, v_expires);

  return query select v_id, v_token, v_expires, v_max;
end;
$$;

revoke all on function public.suly_vault_issue_deposit_party(text, integer) from public, anon, authenticated, service_role;
grant execute on function public.suly_vault_issue_deposit_party(text, integer) to authenticated;

-- The owner's list of parties, so revoking one is a button and not a database errand.
create or replace function public.suly_vault_list_deposit_parties_self()
returns table (
  party_id uuid,
  label text,
  created_at timestamptz,
  deposit_count integer,
  max_deposits integer,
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
    raise exception 'owner session required' using errcode = '42501';
  end if;
  return query
    select p.id, p.label, p.created_at, p.deposit_count, p.max_deposits, p.revoked_at
    from public.user_vault_deposit_parties p
    where p.user_id = v_user
    order by p.created_at desc
    limit 100;
end;
$$;

revoke all on function public.suly_vault_list_deposit_parties_self() from public, anon, authenticated, service_role;
grant execute on function public.suly_vault_list_deposit_parties_self() to authenticated;

create or replace function public.suly_vault_revoke_deposit_party(p_party_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or coalesce(auth.role(), '') <> 'authenticated' then
    raise exception 'owner session required' using errcode = '42501';
  end if;
  update public.user_vault_deposit_parties p
     set revoked_at = now()
   where p.id = p_party_id
     and p.user_id = v_user
     and p.revoked_at is null;
  return found;
end;
$$;

revoke all on function public.suly_vault_revoke_deposit_party(uuid) from public, anon, authenticated, service_role;
grant execute on function public.suly_vault_revoke_deposit_party(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- The deposit itself: the only thing the outside role can do
-- ---------------------------------------------------------------------------

create or replace function public.suly_vault_deposit(
  p_party_key text,
  p_service text,
  p_account text,
  p_value text,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, vault
as $$
declare
  v_party public.user_vault_deposit_parties%rowtype;
  v_service text := btrim(coalesce(p_service, ''));
  v_account text := btrim(coalesce(p_account, ''));
  v_value text := coalesce(p_value, '');
  v_secret_id uuid;
  v_deposit_id uuid;
  v_name text;
begin
  if coalesce(btrim(p_party_key), '') = '' then
    raise exception 'deposit key required' using errcode = '42501';
  end if;

  select * into v_party
  from public.user_vault_deposit_parties p
  where p.party_key_hash = encode(digest(btrim(p_party_key), 'sha256'), 'hex');

  if not found then
    raise exception 'deposit_key_invalid' using errcode = 'P0002';
  end if;
  if v_party.revoked_at is not null then
    raise exception 'deposit_key_revoked' using errcode = 'P0001';
  end if;
  if v_party.deposit_count >= v_party.max_deposits then
    raise exception 'deposit_ceiling_reached' using errcode = 'P0001';
  end if;
  if v_service = '' or v_account = '' then
    raise exception 'service and account are required' using errcode = '22023';
  end if;
  if length(v_value) < 8 then
    raise exception 'value too short' using errcode = '22023';
  end if;
  if length(v_value) > 16384 then
    raise exception 'value too long' using errcode = '22023';
  end if;

  -- A fresh name every time: a deposit can never land on an existing secret, so nothing that is
  -- already in the vault can be replaced by an outside party.
  v_name := 'deposit-' || regexp_replace(lower(v_service), '[^a-z0-9]+', '-', 'g') || '-' ||
            regexp_replace(lower(v_account), '[^a-z0-9]+', '-', 'g') || '-' ||
            replace(gen_random_uuid()::text, '-', '');

  v_secret_id := vault.create_secret(
    v_value,
    v_name,
    'deposited by ' || v_party.label || ' for ' || v_service || ' / ' || v_account
  );

  insert into public.user_vault_deposits
    (user_id, party_id, service, account, note, vault_secret_id, value_length)
  values
    (v_party.user_id, v_party.id, v_service, v_account, nullif(btrim(coalesce(p_note, '')), ''), v_secret_id, length(v_value))
  returning id into v_deposit_id;

  update public.user_vault_deposit_parties p
     set deposit_count = p.deposit_count + 1
   where p.id = v_party.id;

  -- The deposit id and nothing else: no value, no echo, no listing.
  return v_deposit_id;
end;
$$;

revoke all on function public.suly_vault_deposit(text, text, text, text, text) from public, anon, authenticated, service_role;
-- The outside role is the point of this function; `anon` is granted so a party can deposit over the
-- REST endpoint with its own key rather than a database password. The party key is the credential
-- either way, and the function refuses without it.
grant execute on function public.suly_vault_deposit(text, text, text, text, text) to suly_vault_depositor, anon;

-- ---------------------------------------------------------------------------
-- The owner's side of a deposit: see what arrived, adopt it or discard it
-- ---------------------------------------------------------------------------

create or replace function public.suly_vault_list_deposits_self()
returns table (
  deposit_id uuid,
  party_label text,
  service text,
  account text,
  note text,
  value_length integer,
  created_at timestamptz,
  state text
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
    raise exception 'owner session required' using errcode = '42501';
  end if;
  return query
    select d.id, p.label, d.service, d.account, d.note, d.value_length, d.created_at,
           case
             when d.adopted_entry_id is not null then 'adopted'
             when d.discarded_at is not null then 'discarded'
             else 'pending'
           end
    from public.user_vault_deposits d
    join public.user_vault_deposit_parties p on p.id = d.party_id
    where d.user_id = v_user
    order by d.created_at desc
    limit 200;
end;
$$;

revoke all on function public.suly_vault_list_deposits_self() from public, anon, authenticated, service_role;
grant execute on function public.suly_vault_list_deposits_self() to authenticated;

create or replace function public.suly_vault_adopt_deposit(
  p_deposit_id uuid,
  p_slot_key text,
  p_allowed_actions text[],
  p_max_uses integer
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_user uuid := auth.uid();
  v_slot text := lower(btrim(coalesce(p_slot_key, '')));
  v_deposit public.user_vault_deposits%rowtype;
  v_entry_id uuid;
begin
  if v_user is null or coalesce(auth.role(), '') <> 'authenticated' then
    raise exception 'owner session required' using errcode = '42501';
  end if;
  if v_slot = '' then
    raise exception 'slot key required' using errcode = '22023';
  end if;

  select * into v_deposit
  from public.user_vault_deposits d
  where d.id = p_deposit_id
    and d.user_id = v_user;

  if not found then
    raise exception 'deposit_not_found' using errcode = 'P0002';
  end if;
  if v_deposit.adopted_entry_id is not null or v_deposit.discarded_at is not null then
    raise exception 'deposit_already_handled' using errcode = 'P0001';
  end if;

  insert into public.user_vault_entries
    (user_id, slot_key, label, description, vault_secret_id, allowed_actions, max_uses, uses_count, created_at, updated_at)
  values
    (v_user, v_slot, v_deposit.service || ' — ' || v_deposit.account,
     'deposited by ' || coalesce(v_deposit.note, 'an outside party'),
     v_deposit.vault_secret_id, coalesce(p_allowed_actions, array[]::text[]),
     greatest(1, least(coalesce(p_max_uses, 100), 10000)), 0, now(), now())
  on conflict (user_id, slot_key) do nothing
  returning id into v_entry_id;

  if v_entry_id is null then
    raise exception 'slot_key_taken' using errcode = '23505';
  end if;

  update public.user_vault_deposits d
     set adopted_entry_id = v_entry_id
   where d.id = v_deposit.id;

  return v_slot;
end;
$$;

revoke all on function public.suly_vault_adopt_deposit(uuid, text, text[], integer) from public, anon, authenticated, service_role;
grant execute on function public.suly_vault_adopt_deposit(uuid, text, text[], integer) to authenticated;

create or replace function public.suly_vault_discard_deposit(p_deposit_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, vault
as $$
declare
  v_user uuid := auth.uid();
  v_deposit public.user_vault_deposits%rowtype;
begin
  if v_user is null or coalesce(auth.role(), '') <> 'authenticated' then
    raise exception 'owner session required' using errcode = '42501';
  end if;

  select * into v_deposit
  from public.user_vault_deposits d
  where d.id = p_deposit_id
    and d.user_id = v_user
    and d.adopted_entry_id is null
    and d.discarded_at is null;

  if not found then
    return false;
  end if;

  -- This project's vault extension has no delete_secret, so the secret row is removed directly.
  delete from vault.secrets s where s.id = v_deposit.vault_secret_id;
  update public.user_vault_deposits d set discarded_at = now() where d.id = v_deposit.id;
  return true;
end;
$$;

revoke all on function public.suly_vault_discard_deposit(uuid) from public, anon, authenticated, service_role;
grant execute on function public.suly_vault_discard_deposit(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- The one-time hand-off link: how a credential we generate reaches a person
-- ---------------------------------------------------------------------------

create table if not exists public.user_vault_handoffs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  token_hash text not null unique,
  label text not null,
  vault_secret_id uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  opened_at timestamptz,
  open_count integer not null default 0,
  constraint user_vault_handoffs_ttl check (expires_at > created_at)
);

comment on table public.user_vault_handoffs is
  'A one-time link that shows exactly one value, once, to whoever opens it. Issued deliberately by the owner for a credential that has to reach an outside party.';

create unique index if not exists uq_user_vault_handoffs_live
  on public.user_vault_handoffs (user_id, vault_secret_id)
  where opened_at is null;

alter table public.user_vault_handoffs enable row level security;
revoke all on table public.user_vault_handoffs from public, anon, authenticated, service_role;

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

create or replace function public.suly_vault_preview_handoff(p_token text)
returns table (label text, expires_at timestamptz, state text)
language plpgsql
stable
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_link public.user_vault_handoffs%rowtype;
begin
  select * into v_link
  from public.user_vault_handoffs h
  where h.token_hash = encode(digest(btrim(coalesce(p_token, '')), 'sha256'), 'hex');
  if not found then
    return query select null::text, null::timestamptz, 'invalid'::text;
    return;
  end if;
  if v_link.opened_at is not null then
    return query select v_link.label, v_link.expires_at, 'opened'::text;
    return;
  end if;
  if v_link.expires_at <= now() then
    return query select v_link.label, v_link.expires_at, 'expired'::text;
    return;
  end if;
  return query select v_link.label, v_link.expires_at, 'open'::text;
end;
$$;

revoke all on function public.suly_vault_preview_handoff(text) from public, anon, authenticated, service_role;
grant execute on function public.suly_vault_preview_handoff(text) to anon, authenticated;

-- One open, then the link is spent. Whoever holds the token is the recipient, so this deliberately
-- does not require a session; it is the only function in the vault family that answers without one.
create or replace function public.suly_vault_open_handoff(p_token text)
returns table (label text, secret_value text)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, vault
as $$
declare
  v_link public.user_vault_handoffs%rowtype;
  v_value text;
begin
  select * into v_link
  from public.user_vault_handoffs h
  where h.token_hash = encode(digest(btrim(coalesce(p_token, '')), 'sha256'), 'hex')
  for update;

  if not found then
    raise exception 'handoff_invalid' using errcode = 'P0002';
  end if;
  if v_link.opened_at is not null then
    raise exception 'handoff_already_opened' using errcode = 'P0001';
  end if;
  if v_link.expires_at <= now() then
    raise exception 'handoff_expired' using errcode = 'P0001';
  end if;

  select d.decrypted_secret into v_value
  from vault.decrypted_secrets d
  where d.id = v_link.vault_secret_id;

  if v_value is null then
    raise exception 'vault_secret_missing' using errcode = 'P0002';
  end if;

  update public.user_vault_handoffs h
     set opened_at = now(), open_count = h.open_count + 1
   where h.id = v_link.id;

  return query select v_link.label, v_value;
end;
$$;

revoke all on function public.suly_vault_open_handoff(text) from public, anon, authenticated, service_role;
grant execute on function public.suly_vault_open_handoff(text) to anon, authenticated;

commit;
