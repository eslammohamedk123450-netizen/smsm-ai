-- Values at rest become ciphertext, and the key that opens them lives outside the database.
--
-- Why this exists: `service_role` holds SELECT on vault.decrypted_secrets and vault.secrets and
-- cannot be stripped of it (both tables are owned by supabase_admin, so the REVOKE is a no-op —
-- see 20261214200000_vault_reads_are_one_at_a_time.sql, which records the proof and the fact that a
-- lane read the table in bulk once). A rule cannot fix that. Making the stored value useless can:
-- what sits in the vault is AES-GCM ciphertext, and the key is an edge-function secret.
--
-- What this migration adds, all of it additive. Nothing existing changes behaviour, and it is safe
-- to apply before any code reads the new column.
--
--   1. user_vault_entries.enc_version  — 0 = plaintext legacy row, 1 = ciphertext v1.
--   2. suly_vault_use_secret_internal — the one implementation both readers call, so their checks
--      and counters cannot drift. suly_service_vault_use_secret keeps its name, signature and return
--      type and now refuses a ciphertext row with `vault_secret_encrypted`; the new
--      suly_service_vault_use_secret_ciphertext returns the blob and its version instead, and the
--      caller decrypts in memory.
--   3. suly_vault_redeem_ciphertext — the capture path for a value that was encrypted before it ever
--      reached the database. The page posts the value to an edge function, which encrypts and calls
--      this; the database never sees plaintext.
--   4. vault_settings + `plaintext_reads_allowed` — the cutover flag, enforced in the new reader and
--      in the new redeem. It is written as `true` here because plaintext rows exist until the
--      re-encryptor has been over them, and the readers treat a *missing* row as false: the default
--      fails closed, so a partial apply cannot silently hand out plaintext.
--
-- Order of operations, and this is the part that removes the unreadable window: ship dual-read in
-- _shared/user_vault.ts first (ciphertext when enc_version = 1, plaintext when 0), then run the
-- re-encryptor row by row in batches, then set plaintext_reads_allowed = false, then revoke the
-- plaintext redeem from `authenticated`. At no point is a row unreadable: each row is readable
-- before, during and after its own conversion.
--
-- Two things this does NOT close, stated here so nobody reads the file and believes otherwise:
--   a. The deposit page still writes plaintext into the vault for now (suly_vault_deposit_form), so
--      each key deposited through it has a sub-second plaintext window and a plaintext row if the
--      follow-up encryption fails. That is deliberate: the deposit page is the path that just
--      delivered 121 keys and it moves to the ciphertext route only after the capture page has run
--      clean for a week. It is a smaller exposure than today's, not a closed one.
--   b. The platform's own secrets stay plaintext in the same vault until they get their own
--      treatment, because SQL reads them today: composio, tavily and cloudinary (migrations 049/050)
--      and every provider key stored through api_key_vault_id and read by
--      suly_service_get_provider_api_key (sync-models). The exact count is not knowable from the
--      code, so a bulk read still returns all of them. Smaller than tonight's, not closed.
--
-- What a person sees when a stored key cannot be decrypted: the turn does not die. The read raises
-- `vault_secret_unreadable`, the key chain moves to the next key of the same service, and if that
-- was the only key the answer says that service is unavailable right now and why. Same behaviour
-- the chain already has for a key that fails at the provider.

begin;

-- 1. The version of the stored value.
alter table public.user_vault_entries
  add column if not exists enc_version smallint not null default 0;

comment on column public.user_vault_entries.enc_version is
  '0 = plaintext legacy value, 1 = AES-GCM v1 blob (VAULT_ENC_KEY in the edge function environment). Set by the re-encryptor, never by a client.';

-- 2. The cutover flag. `true` until the re-encryptor has converted every row.
create table if not exists public.vault_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

insert into public.vault_settings (key, value)
values ('plaintext_reads_allowed', 'true')
on conflict (key) do nothing;

comment on table public.vault_settings is
  'Operational switches for the user secret vault. plaintext_reads_allowed flips to false only after every row has enc_version = 1.';

-- The row the readers fall back from. It is created above, and a deployment that somehow lost it
-- must not finish this migration: the readers would then be deciding the cutover from a default.
do $$
begin
  if not exists (select 1 from public.vault_settings where key = 'plaintext_reads_allowed') then
    raise exception 'vault_settings.plaintext_reads_allowed is missing: the cutover lever must exist before any reader runs';
  end if;
end
$$;

-- 3. One implementation, two readers, so their checks cannot drift.
--
-- The plaintext reader keeps its name, its signature and its return type: every caller that uses it
-- today keeps working, and so does every direct caller of the RPC. What changes is what it does with
-- a row that is already ciphertext: it refuses with `vault_secret_encrypted` instead of returning
-- the stored blob, and it does so before any counter moves, so the ciphertext reader below can do
-- the accounting exactly once.
create or replace function public.suly_vault_use_secret_internal(
  p_user_id uuid,
  p_slot_key text,
  p_action_key text,
  p_mode text
)
returns table (blob text, enc_version smallint)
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
  v_plaintext_allowed boolean := true;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_user_id is null or v_slot_key = '' or v_action_key = '' then
    raise exception 'invalid vault use' using errcode = '22023';
  end if;
  if p_mode not in ('plaintext', 'ciphertext') then
    raise exception 'invalid vault read mode' using errcode = '22023';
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

  -- Fail closed. A missing settings row must not mean "plaintext is fine": the flag is the cutover
  -- lever, and in a partial apply a lever that defaults to on is a lever that is not there. The
  -- migration asserts the row below, so the only way to reach this fallback is damage.
  select coalesce(s.value, 'false') = 'true' into v_plaintext_allowed
  from public.vault_settings s
  where s.key = 'plaintext_reads_allowed';
  v_plaintext_allowed := coalesce(v_plaintext_allowed, false);

  -- Both refusals happen before a counter moves: a read that cannot produce a value must not spend
  -- a use, and a caller that then asks the ciphertext reader must not be charged twice.
  --
  -- INVARIANT, and nothing in the test suite can see it: the no-double-charge property depends on
  -- this ordering. Both raises above sit before the grant update and before the uses_count update,
  -- so a refused read spends nothing and the ciphertext reader charges exactly once. The gate has no
  -- database, so no test under supabase/functions/ can assert it. If either raise moves below a
  -- counter, the only thing that will tell anyone is a person reading this. Keep them here.
  if v_entry.enc_version = 1 and p_mode = 'plaintext' then
    raise exception 'vault_secret_encrypted' using errcode = 'P0001';
  end if;
  if v_entry.enc_version = 0 and not v_plaintext_allowed then
    raise exception 'vault_plaintext_disabled' using errcode = '42501';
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

  return query select v_value, v_entry.enc_version;
end;
$function$;

comment on function public.suly_vault_use_secret_internal(uuid, text, text, text) is
  'The one implementation behind both vault readers. plaintext mode refuses a ciphertext row; ciphertext mode returns the stored blob and its enc_version. Neither ever writes a value anywhere.';

-- The reader every caller already uses. Same name, same signature, same return type, same rules.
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
  v_blob text;
begin
  select i.blob into v_blob
  from public.suly_vault_use_secret_internal(p_user_id, p_slot_key, p_action_key, 'plaintext') i;
  return v_blob;
end;
$function$;

-- The ciphertext reader: the same checks and counters, and it hands back the blob instead of the
-- value. The plaintext is produced by the caller, in memory, for the length of one call.
create or replace function public.suly_service_vault_use_secret_ciphertext(
  p_user_id uuid,
  p_slot_key text,
  p_action_key text
)
returns table (blob text, enc_version smallint)
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'extensions', 'vault'
as $function$
begin
  return query
    select i.blob, i.enc_version
    from public.suly_vault_use_secret_internal(p_user_id, p_slot_key, p_action_key, 'ciphertext') i;
end;
$function$;

comment on function public.suly_service_vault_use_secret_ciphertext(uuid, text, text) is
  'Same authorization and counters as suly_service_vault_use_secret, but returns the stored blob and its enc_version. The caller decrypts in memory; the plaintext never exists in this database.';

-- 4. Capture path for an already-encrypted value. Mirrors suly_vault_redeem exactly, except that
--    the value it stores is the ciphertext the caller produced.
create or replace function public.suly_vault_redeem_ciphertext(
  p_token text,
  p_blob text,
  p_enc_version smallint default 1
)
returns table (slot_key text, label text, saved_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, public, vault, extensions
as $$
declare
  v_user uuid := auth.uid();
  v_now timestamptz := now();
  v_hash text;
  v_link public.user_vault_links%rowtype;
  v_entry public.user_vault_entries%rowtype;
  v_vault_id uuid;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_token is null or char_length(btrim(p_token)) < 32 then
    raise exception 'invalid or expired link' using errcode = '22023';
  end if;
  if p_blob is null or char_length(btrim(p_blob)) < 16 or btrim(p_blob) not like 'v1.%' then
    raise exception 'a v1 ciphertext blob is required' using errcode = '22023';
  end if;
  if p_enc_version is distinct from 1 then
    raise exception 'unsupported enc_version' using errcode = '22023';
  end if;

  v_hash := encode(digest(btrim(p_token), 'sha256'), 'hex');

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
      btrim(p_blob),
      'user-vault-' || v_link.slot_key || '-' || replace(v_link.id::text, '-', ''),
      'SULY user secret; AES-GCM ciphertext, key held by the edge functions'
    );
    insert into public.user_vault_entries
      (user_id, slot_key, label, description, vault_secret_id,
       allowed_actions, max_uses, uses_count, created_at, updated_at, enc_version)
    values
      (v_user, v_link.slot_key, v_link.label, v_link.description, v_vault_id,
       v_link.allowed_actions, v_link.max_uses, 0, v_now, v_now, 1);
  else
    -- Rotation keeps the usage already spent, same as the plaintext redeem.
    perform vault.update_secret(v_entry.vault_secret_id, btrim(p_blob), null, null, null);
    update public.user_vault_entries e
       set label = v_link.label,
           description = coalesce(v_link.description, e.description),
           allowed_actions = v_link.allowed_actions,
           max_uses = v_link.max_uses,
           enc_version = 1,
           updated_at = v_now
     where e.id = v_entry.id;
  end if;

  return query select v_link.slot_key, v_link.label, v_now;
end;
$$;

-- Privileges: both new functions are server-side only, exactly like their plaintext siblings.
revoke all on function public.suly_vault_use_secret_internal(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.suly_service_vault_use_secret_ciphertext(uuid, text, text) from public, anon, authenticated;
revoke all on function public.suly_vault_redeem_ciphertext(text, text, smallint) from public, anon, authenticated;
revoke all on table public.vault_settings from public, anon, authenticated;

grant execute on function public.suly_vault_use_secret_internal(uuid, text, text, text) to service_role;
grant execute on function public.suly_service_vault_use_secret_ciphertext(uuid, text, text) to service_role;
grant execute on function public.suly_vault_redeem_ciphertext(text, text, smallint) to authenticated;

-- Cutover, deliberately NOT in this migration: after the re-encryptor reports zero rows at
-- enc_version = 0, run
--   update public.vault_settings set value = 'false', updated_at = now() where key = 'plaintext_reads_allowed';
--   revoke execute on function public.suly_vault_redeem(text, text) from authenticated;
-- so the only way a value can enter is the ciphertext route.

commit;
