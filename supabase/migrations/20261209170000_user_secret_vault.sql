begin;

-- Per-user secret vault.
--
-- The value itself never lives in a column any client role can read. It is
-- written straight into Supabase Vault (the platform's supported secret store)
-- and this schema keeps only the vault id plus the display metadata.
--
-- Four rules the rest of this file exists to enforce:
--   1. Write-only: no client-callable function returns a stored value, and no
--      client role holds any privilege on the vault schema.
--   2. One way in: a short-lived, single-use capture link bound to one slot.
--   3. One user, one vault: every client function reads auth.uid() itself and
--      takes no user argument it could be tricked with.
--   4. A ceiling from the start: every secret declares what it may be used for
--      and how many times, so a bug cannot drain it.

create table if not exists public.user_vault_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  slot_key text not null,
  label text not null,
  description text,
  vault_secret_id uuid not null,
  allowed_actions text[] not null default '{}',
  max_uses integer not null default 500,
  uses_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_used_at timestamptz,
  constraint user_vault_entries_slot_key_format check (slot_key ~ '^[a-z0-9][a-z0-9_.-]{1,63}$'),
  constraint user_vault_entries_label_length check (char_length(label) between 1 and 120),
  constraint user_vault_entries_actions check (cardinality(allowed_actions) between 1 and 20),
  constraint user_vault_entries_max_uses check (max_uses between 1 and 100000),
  constraint user_vault_entries_uses_count check (uses_count >= 0),
  constraint user_vault_entries_user_slot_key unique (user_id, slot_key)
);

comment on table public.user_vault_entries is
  'Metadata for one user secret: what it may be used for, its usage ceiling and how far it has been used. The value lives only in Supabase Vault; this table has no value column and is never exposed to client roles.';

create table if not exists public.user_vault_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  slot_key text not null,
  label text not null,
  description text,
  allowed_actions text[] not null,
  max_uses integer not null,
  token_hash text not null unique,
  created_by uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz,
  constraint user_vault_links_ttl check (expires_at > created_at),
  constraint user_vault_links_slot_key_format check (slot_key ~ '^[a-z0-9][a-z0-9_.-]{1,63}$'),
  constraint user_vault_links_label_length check (char_length(label) between 1 and 120),
  constraint user_vault_links_actions check (cardinality(allowed_actions) between 1 and 20),
  constraint user_vault_links_max_uses check (max_uses between 1 and 100000)
);

comment on table public.user_vault_links is
  'Single-use capture links. Only the SHA-256 hash of the token is stored; a link stops working once it is used, expired, revoked, or replaced by a newer link for the same slot.';

create index if not exists idx_user_vault_links_user
  on public.user_vault_links (user_id, created_at desc);
create index if not exists idx_user_vault_links_open
  on public.user_vault_links (expires_at)
  where used_at is null and revoked_at is null;

alter table public.user_vault_entries enable row level security;
alter table public.user_vault_links enable row level security;

-- No policies are defined on purpose: clients reach these tables only through
-- the security definer functions below, and hold no table privilege at all.
revoke all on table public.user_vault_entries from public, anon, authenticated;
revoke all on table public.user_vault_links from public, anon, authenticated;
grant select on table public.user_vault_entries to service_role;
grant select on table public.user_vault_links to service_role;

-- ---------------------------------------------------------------------------
-- Issuing a link
-- ---------------------------------------------------------------------------

create or replace function public.suly_vault_issue_link_internal(
  p_user_id uuid,
  p_slot_key text,
  p_label text,
  p_description text,
  p_allowed_actions text[],
  p_max_uses integer,
  p_ttl_minutes integer,
  p_created_by uuid
)
returns table (link_id uuid, link_token text, link_expires_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_slot_key text := lower(btrim(coalesce(p_slot_key, '')));
  v_label text := btrim(coalesce(p_label, ''));
  v_actions text[];
  v_ttl integer := coalesce(p_ttl_minutes, 30);
  v_max_uses integer := coalesce(p_max_uses, 500);
  v_token text;
  v_id uuid := gen_random_uuid();
  v_expires timestamptz;
begin
  if p_user_id is null then
    raise exception 'user required' using errcode = '22023';
  end if;
  if v_slot_key !~ '^[a-z0-9][a-z0-9_.-]{1,63}$' then
    raise exception 'invalid slot key' using errcode = '22023';
  end if;
  if char_length(v_label) not between 1 and 120 then
    raise exception 'invalid label' using errcode = '22023';
  end if;
  if v_ttl < 5 or v_ttl > 1440 then
    raise exception 'invalid link lifetime' using errcode = '22023';
  end if;
  if v_max_uses < 1 or v_max_uses > 100000 then
    raise exception 'invalid usage ceiling' using errcode = '22023';
  end if;

  -- Every secret states what it may be used for. An empty list would be a
  -- secret that nothing can use, so it is refused rather than stored inert.
  select array_agg(distinct lower(btrim(a)) order by lower(btrim(a)))
    into v_actions
  from unnest(coalesce(p_allowed_actions, '{}'::text[])) a
  where btrim(a) <> '';

  if v_actions is null or cardinality(v_actions) < 1 or cardinality(v_actions) > 20 then
    raise exception 'invalid action list' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_actions) a where a !~ '^[a-z0-9][a-z0-9_.:-]{1,63}$') then
    raise exception 'invalid action key' using errcode = '22023';
  end if;

  -- One open link per slot: asking again retires the previous unused link so
  -- the number of live ways into a vault stays countable.
  update public.user_vault_links l
     set revoked_at = now()
   where l.user_id = p_user_id
     and l.slot_key = v_slot_key
     and l.used_at is null
     and l.revoked_at is null;

  v_token := encode(gen_random_bytes(32), 'hex');
  v_expires := now() + make_interval(mins => v_ttl);

  insert into public.user_vault_links
    (id, user_id, slot_key, label, description, allowed_actions, max_uses,
     token_hash, created_by, created_at, expires_at)
  values
    (v_id, p_user_id, v_slot_key, v_label,
     nullif(btrim(coalesce(p_description, '')), ''),
     v_actions, v_max_uses,
     encode(digest(v_token, 'sha256'), 'hex'), p_created_by, now(), v_expires);

  return query select v_id, v_token, v_expires;
end;
$$;

revoke all on function public.suly_vault_issue_link_internal(uuid, text, text, text, text[], integer, integer, uuid)
  from public, anon, authenticated;

-- The user's own link, from the app.
create or replace function public.suly_vault_issue_link(
  p_slot_key text,
  p_label text,
  p_allowed_actions text[],
  p_description text default null,
  p_max_uses integer default 500,
  p_ttl_minutes integer default 30
)
returns table (link_id uuid, link_token text, link_expires_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return query
    select l.link_id, l.link_token, l.link_expires_at
    from public.suly_vault_issue_link_internal(
      v_user, p_slot_key, p_label, p_description, p_allowed_actions, p_max_uses, p_ttl_minutes, v_user
    ) l;
end;
$$;

-- The agent's route: a link for the user the request belongs to. The raw token
-- is returned once, to be sent to that user; it is not stored anywhere.
create or replace function public.suly_service_vault_issue_link(
  p_user_id uuid,
  p_slot_key text,
  p_label text,
  p_allowed_actions text[],
  p_description text default null,
  p_max_uses integer default 500,
  p_ttl_minutes integer default 30
)
returns table (link_id uuid, link_token text, link_expires_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  return query
    select l.link_id, l.link_token, l.link_expires_at
    from public.suly_vault_issue_link_internal(
      p_user_id, p_slot_key, p_label, p_description, p_allowed_actions, p_max_uses, p_ttl_minutes, null
    ) l;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reading a link's state (never its target value: there is no value yet)
-- ---------------------------------------------------------------------------

create or replace function public.suly_vault_preview_link(p_token text)
returns table (
  slot_key text,
  label text,
  description text,
  allowed_actions text[],
  max_uses integer,
  expires_at timestamptz,
  link_state text
)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_user uuid := auth.uid();
  v_hash text;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_token is null or char_length(btrim(p_token)) < 32 then
    return;
  end if;
  v_hash := encode(digest(btrim(p_token), 'sha256'), 'hex');

  return query
    select l.slot_key, l.label, l.description, l.allowed_actions, l.max_uses, l.expires_at,
           case
             when l.used_at is not null then 'used'
             when l.revoked_at is not null then 'revoked'
             when l.expires_at <= now() then 'expired'
             else 'open'
           end
    from public.user_vault_links l
    where l.token_hash = v_hash
      and l.user_id = v_user;
end;
$$;

-- ---------------------------------------------------------------------------
-- Redeeming a link: the only path a value takes into the vault
-- ---------------------------------------------------------------------------

create or replace function public.suly_vault_redeem(p_token text, p_value text)
returns table (slot_key text, label text, saved_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, vault
as $$
declare
  v_user uuid := auth.uid();
  v_hash text;
  v_link public.user_vault_links%rowtype;
  v_value text := coalesce(p_value, '');
  v_entry public.user_vault_entries%rowtype;
  v_vault_id uuid;
  v_now timestamptz := now();
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  -- A rejected value must not burn the link, so every check that can fail on
  -- user input runs before the link is consumed. None of these messages may
  -- contain the value.
  if char_length(v_value) < 1 or char_length(v_value) > 16384 then
    raise exception 'invalid secret length' using errcode = '22023';
  end if;
  if char_length(btrim(v_value)) = 0 then
    raise exception 'empty secret' using errcode = '22023';
  end if;
  if p_token is null or char_length(btrim(p_token)) < 32 then
    raise exception 'invalid or expired link' using errcode = '22023';
  end if;

  v_hash := encode(digest(btrim(p_token), 'sha256'), 'hex');

  -- Consume and validate in one statement: two concurrent submissions of the
  -- same link cannot both find it open.
  update public.user_vault_links l
     set used_at = v_now
   where l.token_hash = v_hash
     and l.user_id = v_user
     and l.used_at is null
     and l.revoked_at is null
     and l.expires_at > v_now
  returning * into v_link;

  if v_link.id is null then
    raise exception 'invalid or expired link' using errcode = '22023';
  end if;

  select * into v_entry
  from public.user_vault_entries e
  where e.user_id = v_user
    and e.slot_key = v_link.slot_key;

  if v_entry.id is null then
    v_vault_id := vault.create_secret(
      v_value,
      'user-vault-' || v_link.slot_key || '-' || replace(v_link.id::text, '-', ''),
      'SULY user secret; write-only, readable only by the service role'
    );
    insert into public.user_vault_entries
      (user_id, slot_key, label, description, vault_secret_id,
       allowed_actions, max_uses, uses_count, created_at, updated_at)
    values
      (v_user, v_link.slot_key, v_link.label, v_link.description, v_vault_id,
       v_link.allowed_actions, v_link.max_uses, 0, v_now, v_now);
  else
    -- Rotation keeps the usage already spent: re-adding a key must not refill
    -- a ceiling the user has been watching. The scope and ceiling are what the
    -- user just approved on this link's own page.
    perform vault.update_secret(v_entry.vault_secret_id, v_value, null, null, null);
    update public.user_vault_entries e
       set label = v_link.label,
           description = coalesce(v_link.description, e.description),
           allowed_actions = v_link.allowed_actions,
           max_uses = v_link.max_uses,
           updated_at = v_now
     where e.id = v_entry.id;
  end if;

  return query select v_link.slot_key, v_link.label, v_now;
end;
$$;

-- ---------------------------------------------------------------------------
-- What the owner can see: presence, scope, usage - never value
-- ---------------------------------------------------------------------------

create or replace function public.suly_vault_list_self()
returns table (
  slot_key text,
  label text,
  description text,
  allowed_actions text[],
  max_uses integer,
  uses_count integer,
  created_at timestamptz,
  updated_at timestamptz,
  last_used_at timestamptz,
  has_value boolean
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
    select e.slot_key, e.label, e.description, e.allowed_actions, e.max_uses, e.uses_count,
           e.created_at, e.updated_at, e.last_used_at,
           (e.vault_secret_id is not null)
    from public.user_vault_entries e
    where e.user_id = v_user
    order by e.updated_at desc;
end;
$$;

create or replace function public.suly_vault_delete_self(p_slot_key text)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, vault
as $$
declare
  v_user uuid := auth.uid();
  v_slot_key text := lower(btrim(coalesce(p_slot_key, '')));
  v_entry public.user_vault_entries%rowtype;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if v_slot_key = '' then
    return false;
  end if;

  delete from public.user_vault_entries e
   where e.user_id = v_user
     and e.slot_key = v_slot_key
  returning * into v_entry;

  if v_entry.id is null then
    return false;
  end if;

  delete from vault.secrets s where s.id = v_entry.vault_secret_id;

  update public.user_vault_links l
     set revoked_at = now()
   where l.user_id = v_user
     and l.slot_key = v_slot_key
     and l.used_at is null
     and l.revoked_at is null;

  return true;
end;
$$;

create or replace function public.suly_vault_revoke_link(p_link_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
  v_count integer;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  update public.user_vault_links l
     set revoked_at = now()
   where l.id = p_link_id
     and l.user_id = v_user
     and l.used_at is null
     and l.revoked_at is null;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

-- ---------------------------------------------------------------------------
-- Server-side use. The one function that returns a value, reachable only with
-- the service role, for the call site that needs the credential (an outbound
-- request), never for a model's context. Its permission and ceiling checks
-- live in the permission migration that follows this one.
-- ---------------------------------------------------------------------------

create or replace function public.suly_service_vault_list(p_user_id uuid)
returns table (
  slot_key text,
  label text,
  description text,
  allowed_actions text[],
  max_uses integer,
  uses_count integer,
  created_at timestamptz,
  updated_at timestamptz,
  last_used_at timestamptz,
  has_value boolean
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
    select e.slot_key, e.label, e.description, e.allowed_actions, e.max_uses, e.uses_count,
           e.created_at, e.updated_at, e.last_used_at,
           (e.vault_secret_id is not null)
    from public.user_vault_entries e
    where e.user_id = p_user_id
    order by e.updated_at desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on function public.suly_vault_issue_link(text, text, text[], text, integer, integer) from public, anon, authenticated;
revoke all on function public.suly_vault_preview_link(text) from public, anon, authenticated;
revoke all on function public.suly_vault_redeem(text, text) from public, anon, authenticated;
revoke all on function public.suly_vault_list_self() from public, anon, authenticated;
revoke all on function public.suly_vault_delete_self(text) from public, anon, authenticated;
revoke all on function public.suly_vault_revoke_link(uuid) from public, anon, authenticated;
revoke all on function public.suly_service_vault_issue_link(uuid, text, text, text[], text, integer, integer) from public, anon, authenticated;
revoke all on function public.suly_service_vault_list(uuid) from public, anon, authenticated;

grant execute on function public.suly_vault_issue_link(text, text, text[], text, integer, integer) to authenticated;
grant execute on function public.suly_vault_preview_link(text) to authenticated;
grant execute on function public.suly_vault_redeem(text, text) to authenticated;
grant execute on function public.suly_vault_list_self() to authenticated;
grant execute on function public.suly_vault_delete_self(text) to authenticated;
grant execute on function public.suly_vault_revoke_link(uuid) to authenticated;

grant execute on function public.suly_service_vault_issue_link(uuid, text, text, text[], text, integer, integer) to service_role;
grant execute on function public.suly_service_vault_list(uuid) to service_role;

commit;
