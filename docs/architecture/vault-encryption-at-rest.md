# The vault, encrypted at rest

Status: designed and approved 2026-12-15. Migration and crypto module built; the read path
(dual-read), the re-encryptor and the cutover are the next three steps and are not in this change.

## The problem, exactly

`service_role` holds `SELECT` on `vault.decrypted_secrets` and `vault.secrets`, and it cannot be
stripped: both tables are owned by `supabase_admin`, so a `REVOKE` from `postgres` is a no-op. Every
edge function and every lane holds that key. So `select * from vault.decrypted_secrets` prints every
secret in the project, and it already happened once (recorded in
`20261214200000_vault_reads_are_one_at_a_time.sql`).

A rule cannot fix that. Making the stored value useless can.

## The shape

- **What is stored** is AES-GCM ciphertext, as the vault secret's value: `v1.<iv>.<ciphertext>`,
  256-bit key, a fresh 12-byte IV per write, and the associated data binds each blob to one entry
  (`<user id>:<slot key>`), so a blob cannot be moved between rows and still open.
- **Where the key lives** is the edge functions' environment: `VAULT_ENC_KEY`. Never in the
  database, never in a migration, never in the repo. `VAULT_ENC_KEY_PREV` exists only during a
  rotation.
- **What decrypts** is not SQL, which cannot hold a key safely. `suly_service_vault_use_secret_ciphertext`
  keeps every check the plaintext reader has — action, ceiling, grant, counters — and returns the
  blob and its version. `useUserSecret` in `_shared/user_vault.ts` decrypts in memory. Its signature
  does not change, so `service_keys.ts` and `vault_provider_key.ts` are untouched.
- The plaintext exists only inside one function call. It is never in the database, a log, an error
  message or a tool result.

## Key custody, because losing it loses everything

113 keys are stored. Polt's store is write-only, so most cannot be re-deposited; losing the key
means re-creating keys at each provider by hand.

- A copy of `VAULT_ENC_KEY` is kept in the owner's own Instinct vault: a different store under a
  different operator, which is what makes it a backup rather than a copy. It is written by the
  process that generates it, through a vault link, so no value passes through a chat or a log.
- **Rotation:** put the new key in `VAULT_ENC_KEY` and the old one in `VAULT_ENC_KEY_PREV`; both
  open rows during the window; run the re-encryptor, which writes every row under the new key;
  read back every row; only then retire `VAULT_ENC_KEY_PREV`. No downtime, and no row is ever
  written under a key that is about to disappear.
- **Loss** is total for the 113. That is the trade this design makes, and it is the owner's
  decision, recorded here so it is not rediscovered later.

## Order of work, and the window

1. **Dual-read.** `useUserSecret` treats a value as ciphertext when the entry's `enc_version` is 1
   and as plaintext when it is 0. Nothing is written yet.
2. **Re-encryptor.** Batches of 20 rows: read one plaintext through the existing reader, encrypt in
   memory, write the blob through a ciphertext-only RPC, set `enc_version = 1`. Per-row, so every
   row is readable before, during and after its own conversion. Resumable, because it selects
   `enc_version = 0`.
3. **Cutover.** `plaintext_reads_allowed = false`, and the plaintext redeem is revoked from
   `authenticated`, so a future write cannot silently store plaintext. Reversible for one release.

**The window answer:** with dual-read shipped first there is no window where a key is unreadable.
The only gap is the deposit page, below.

## Two things this does not close

- **The deposit page still writes plaintext** through `suly_vault_deposit_form`, so each key
  deposited there has a sub-second plaintext window, and a plaintext row if the follow-up
  encryption fails. Deliberate: that page is the path that just delivered 121 keys, and it moves to
  the ciphertext route only after the capture page has run clean for a week.
- **The platform's own secrets** stay plaintext in the same vault, because SQL reads them today:
  composio, tavily and cloudinary (migrations 049/050), and every provider key stored through
  `api_key_vault_id` and read by `suly_service_get_provider_api_key` (used by `sync-models`). The
  exact count is not known from the code alone, which is itself the point: a bulk read still returns
  all of them.

Both are smaller exposures than tonight's. Neither is closed, and this note is where that is said.

## What a person sees when a stored key cannot be decrypted

In his words: «لو مفتاح مش مقروء، الدور مش بيقف. بتروح للمفتاح اللي بعده في نفس الخدمة، ولو ده كان المفتاح الوحيد بتقول الخدمة دي مش متاحة دلوقتي وبتقول السبب.» The turn completes, the rest
of the answer arrives, and the failure is named rather than hidden. It is the same behaviour the key
chain already has for a key that fails at the provider.

## How the migration proves itself without printing anything

- Per row: decrypt to memory, encrypt again with a fresh IV, decrypt that, compare the two
  plaintexts byte for byte inside the same call, discard both. The comparison returns a boolean.
- What is logged: the entry id and `ok: true` or `ok: false`. No value, no prefix, no length, no
  hash of the value.
- Progress is a count of rows: `select count(*) from user_vault_entries where enc_version = 0`.
- The runner has no debug branch and no dry-run that prints.
- The read-back check runs through the same function the app uses, so it exercises the real path.
