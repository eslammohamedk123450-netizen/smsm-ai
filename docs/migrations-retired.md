# Migrations that left the tree, and why

A migration file is a claim that the tree can build the database. When the thing it
builds or guards no longer exists, the file is a claim about nothing, and it stays in
the tree looking like protection. This page records each one that left, with what was
checked before it went, and the ones that stayed because something is genuinely missing.

Measured 22 Dec 2026 against the live database.

## Retired

### `042_security_hardening` (version `042`)

Guarded `public.profiles` with a trigger (`suly_guard_legacy_profile_fields`) that
stopped a client from editing privilege, balance and subscription fields.

- `public.profiles` does not exist in the live database: `relation "profiles" does not exist`.
  The table it guarded was replaced by `suly_profiles` (679 rows).
- The trigger function and the trigger are both absent.
- The trigger block is guarded by `if to_regclass('public.profiles') is not null`. The one
  statement the file does not guard is
  `revoke execute on function public.claim_rewarded_ad(uuid) from authenticated;`, and that
  function is created in `015_rewarded_ads.sql:30`.
- Built from the tree, the trigger block is skipped and the revoke finds its function, so the
  file is a successful no-op. Applied to the live database it is not: measured 22 Dec,
  `public.profiles` is absent and `claim_rewarded_ad` is absent too, so that unguarded revoke
  would raise rather than pass quietly.

The protection moved with the table. The file guards a table that is gone, and the one
statement it does not guard has nothing to act on in the live database either.

### `026_conversation_share_status` (version `026`) - NOT retired

Created `suly_get_conversation_share_status(uuid)`.

The first reading said "the feature does not exist, so the file is a leftover". That was
wrong, and what showed it was the security test, not the schema:
`supabase/tests/agent_security_boundary_regression.sql` asserts on both
`suly_set_conversation_sharing` and `suly_get_conversation_share_status`.

- `suly_set_conversation_sharing(uuid, boolean)` exists in the live database.
- `suly_get_conversation_share_status(uuid)` does not.

Sharing exists with its setter and without its getter, and this file is the only place
the getter is defined. Deleting it would delete the definition and leave the test
pointing at nothing. It stays until the getter is applied.

## Deferred, and still in the tree

### `019_provider_visibility_control` (version `019`)

Created `suly_admin_set_provider_lifecycle(provider_id, enabled, hide_models)`: one
atomic call that disables a provider and hides its models together.

- The function is absent, and no function in the database does the same thing by
  another name.
- An administrator can still update `ai_providers` and `ai_models` by hand, but without
  the atomic step a provider can be switched off while its models stay visible.

Real gap, not a dead file. It stays until the gap is closed.

## Checked and kept

### `043_admin_change_audit` and `044_audit_sensitive_value_redaction`

- `admin_audit_logs` exists with its full column set and holds 0 rows.
- No trigger anywhere in the database is named `audit`, and `suly_capture_admin_change`
  is absent, so a direct edit from the dashboard or SQL is not recorded.
- But 23 `suly_admin_*` functions insert into `admin_audit_logs` themselves, so an
  administrator acting through those functions is recorded.
- No function body contains `redact`, so `old_value` and `new_value` are stored raw.

Partial, not absent: the function paths are audited, direct edits are not, and nothing
is redacted.
