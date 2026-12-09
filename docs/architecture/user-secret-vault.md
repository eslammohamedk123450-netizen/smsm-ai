# User secret vault

A per-user store for credentials a person adds themselves — API keys, tokens —
plus the permission layer that decides what may be done with them.

Status: built on `feat/user-secret-vault`, not deployed, not merged.

## The four rules

1. **Write-only.** A stored value can be used and never read back: not by the
   user, not by the agent, not by the app. There is no RPC that returns a
   stored value to a client role, and the interface says so before the user
   pastes anything in. A promise of write-only that turns out to be readable is
   worse than no promise.
2. **One way in.** A value enters through a short-lived, single-use link bound
   to one slot. The link stops working when it is used, when it expires, when
   the owner revokes it, or when a newer link replaces it. Only the SHA-256 hash
   of the token is stored.
3. **One user, one vault.** Every client function reads `auth.uid()` itself and
   takes no user argument, so there is nothing to spoof. Two users' rows are
   unreachable from each other's session, proven by a test rather than by
   reading the query.
4. **Permission and ceiling.** A stored secret is not a licence to use it. Using
   one takes a grant the user gave on a link — allow once or allow always, for
   one secret and one action — and the secret's own usage ceiling is checked in
   the same function that hands out the value, so a secret that reaches its
   ceiling stops working instead of failing open.

## Where the value lives

Supabase Vault, the platform's supported secret store, not a column of our own:

- `vault.create_secret(value, name, description)` on capture,
  `vault.update_secret(...)` on rotation.
- `vault.decrypted_secrets` is reachable only inside `security definer`
  functions owned by the database, and only from the service role.
- No hand-rolled cryptography, no key management of our own.

Our tables hold metadata only, and no client role has any privilege on them:

| Table | Holds |
| --- | --- |
| `user_vault_entries` | slot key, label, allowed actions, `max_uses`, `uses_count`, `last_used_at`, the vault id |
| `user_vault_links` | a pending capture: slot, label, declared actions, declared ceiling, token hash, expiry, `used_at` |
| `user_vault_permission_requests` | one question the agent asked: slot, action, reason, token hash, expiry, answer |
| `user_vault_grants` | one answer: `once` or `always`, `uses_limit`, `uses_count`, status, revoked_at |

Grants are never deleted on revocation — the row is the audit trail.

### Why not reuse `api_keys`

`api_keys` (migration 001) is a global provider-key table: one row per provider,
no `user_id`, an encrypted blob, reachable only by the service role. It holds the
platform's own upstream credentials, not a user's. Reusing it would mean giving
it a user dimension it was never designed for; the vault keeps the same *pattern*
(Vault for values, a metadata table beside it) and adds the ownership, the
permission layer and the audit trail.

## Flows

**Add a secret.** The agent (or the vault screen) issues a capture link for one
slot, declaring what the secret may be used for and its ceiling. The user opens
it, sees the scope and the ceiling, pastes the value, and the value goes straight
to Vault. The link dies in the same transaction. Rotating a key keeps the usage
already spent: re-adding a key must not refill a ceiling the user has been
watching.

**Ask for permission.** The agent asks for one secret and one action with a
reason. The link shows the secret's label, the action, the reason and how much of
the ceiling is left. The answer is the user's, and the two yes answers are
different:

- **Allow once** — one use, and the grant dies after that use or after 15 minutes
  unused.
- **Allow always** — no link expiry, but it stops at the secret's remaining
  ceiling and can be revoked at any time.
- **Deny** — recorded as a denied request, no grant.

A new answer replaces the previous permission for the same secret and action, so
"allow once" after "allow always" narrows rather than stacks.

**Use a secret.** `suly_service_vault_use_secret(user, slot, action)` is the only
function that returns a value. It locks the entry, checks the action is in the
declared list, checks the ceiling, finds a live grant, increments both counters,
and only then returns the value. Every refusal raises instead of falling back.

**Audit and revoke.** The vault screen lists, per grant: secret label, action,
once or always, uses out of limit, status (active, consumed, revoked, expired),
and the last time it was used. Active grants can be revoked there. Denied and
expired requests stay visible in the request log. No value appears in any of it —
counts and actions only.

## What the client can call

`authenticated`:

- `suly_vault_issue_link`, `suly_vault_preview_link`, `suly_vault_redeem`
- `suly_vault_list_self`, `suly_vault_delete_self`, `suly_vault_revoke_link`
- `suly_vault_request_permission`, `suly_vault_preview_permission`,
  `suly_vault_answer_permission`
- `suly_vault_list_grants_self`, `suly_vault_list_permission_requests_self`,
  `suly_vault_revoke_grant`

`service_role` only: `suly_service_vault_issue_link`,
`suly_service_vault_request_permission`, `suly_service_vault_list`,
`suly_service_vault_list_grants`, and the single reader
`suly_service_vault_use_secret`.

`anon` can call none of them. The `_internal` helpers are executable by nobody
but their definer.

## Agent side

`supabase/functions/_shared/user_vault.ts` is the server module: mint a capture
link, ask for permission, list metadata, list grants, and `useUserSecret` for the
call site that needs the credential. It also exports the three tool definitions a
model may see — `vault.list`, `vault.request_secret`, `vault.request_permission` —
and `executeUserVaultTool`, which can return metadata and links and nothing else.
A value cannot reach a model through this module: no tool returns one, and
`useUserSecret` throws a typed `VaultUseError` instead of degrading.

## How the agent reaches it

The three tools are skills, not built-ins: `supabase/functions/ai-router/skills/families/vault.ts`
declares `vault.list`, `vault.request_secret` and `vault.request_permission`, and each one runs
through `executeUserVaultTool` in the module above. They go through the existing generic skill
branch in `ai-router/index.ts` (the one that calls `runSkill`), so no dispatch branch was added
for them and no other function or table changed.

All three are `read`: minting a link writes one expiring row and hands back a URL the user has to
open, and asking for permission writes one request the user has to answer. Neither changes
anything outside the vault, and neither can return a value.

Registration is the test file `skills/tests/vault.test.ts`. A skill is offered to the planner only
when a test named `<id>: ...` passes and `skills/verify/run.ts` records its fingerprint in
`skills/registry-gate.ts`; a family with no such test is refused by the runner. The suite also
checks the schema this family declares against `userVaultTools`, so the two cannot drift, and
calls the tools through `getAgentToolsFromDatabase` and `runSkill` the way the loop does.

`agent_tool_registry` needs no rows: for a skill, a missing row means enabled, and a row with
`enabled = false` is the switch that turns one off. That differs from a built-in tool, which stays
unavailable until a row enables it.

**Not applied yet.** The two migrations are not on the live project (`PGRST205` for
`public.user_vault_entries`, `PGRST202` for the `suly_vault_*` and `suly_service_vault_*`
functions), so every skill above answers "the vault is not switched on yet" until someone with a
database credential applies them. That is the one step left; it is not something the code can
route around.

The rules the model follows are in the planner's own instruction, not only here: `buildPlannerVaultPolicy()`
and `buildChatVaultPolicy()` in `_shared/integration_policy.ts` are carried by the planner prompt and by
the agent-mode system prompt, so the agent asks for a link instead of a value without being reminded.
`integration_policy_test.ts` pins those rules, and `skills/tests/vault.test.ts` pins the consequence:
no vault tool accepts a secret as input, so a link is the only path a secret can arrive by.

A link has to be absolute to be worth sending. `EXPO_PUBLIC_WEB_BASE_URL` is the Pages path
(`/smsm-ai`), so `vault-service.ts` builds links from `EXPO_PUBLIC_VAULT_LINK_BASE` when it is set
and the server side falls back to the Pages origin when `SULY_PUBLIC_WEB_BASE_URL` is unset.

## Interface

- `apps/mobile/app/(protected)/vault.tsx` — the vault: write-only notice, entries
  with scope and usage, grants with revoke, request log, and an add-secret form
  that mints a link and opens it.
- `apps/mobile/app/vault.tsx` — the capture page a link opens. The value is typed
  into a masked field, sent, and dropped from state; the success screen says it
  can never be shown again.
- `apps/mobile/app/vault-permission.tsx` — the permission page: allow once, allow
  always, or deny, with the action, the reason and the remaining uses in front of
  the user.
- Settings → "خزنة الأسرار" opens the vault.

`SULY_PUBLIC_WEB_BASE_URL` supplies the public base for links. The app builds its
own links from its runtime origin when that variable is unset.

## Tests

**SQL** — `supabase/tests/user_secret_vault_regression.sql`, one transaction,
rolled back. It proves: no client role holds a table privilege or a
value-returning function; the value lands in Vault and only the service role can
read it back; a used, expired, superseded or foreign capture link is refused; a
used link cannot be replayed; allow-once works once and then dies (both by use and
by its clock); allow-always persists but stops at the ceiling; a revoked grant
stops working immediately; a second user cannot list, preview, redeem, answer or
delete anything of the first user's; the audit view carries counts and statuses
and keeps revoked grants; deleting an entry removes the vault row.

Run it against any empty PostgreSQL 14+ database:

```bash
DATABASE_URL=postgresql://postgres@127.0.0.1:5432/vaulttest \
  supabase/tests/local/run-user-secret-vault-local.sh
```

`supabase/tests/local/supabase-stubs.sql` recreates only the Supabase-provided
pieces (roles, `auth.uid()`/`auth.role()`, the `vault` schema) and must never be
applied to a real project. It falls back to plain stand-ins for `digest` and
`gen_random_bytes` when pgcrypto is not installed locally; production always uses
the real extension installed by migration 013.

The assertions were checked against mutants, not just against the finished code:
removing the single-use guard, the grant check, the ceiling check, the user scope
in a lookup, or widening allow-once each make the suite fail on the specific
claim it protects.

**TypeScript** — `supabase/functions/_shared/user_vault.test.ts` (`deno test`),
also run by `verify-agent-queue.yml`. It proves the tool layer has no value
reader, that row mapping drops columns the database might grow later, that scope
and ceiling are declared in the same call that mints a link, and that every
refusal maps to a typed code.

## Limits worth knowing

- The value travels to Postgres in the RPC body. Supabase does not log request
  bodies, and nothing in this code path logs or echoes it, but the client device
  is inside the trust boundary while the user pastes.
- No notification when a link is minted: the agent has to send it. A user who
  ignores a link is protected by its 30-minute default life.
- Rotating a secret keeps `uses_count` but takes the newly declared scope and
  ceiling from the link the user just approved. If that is too generous for a
  rotated key, narrow it on the capture page instead of raising it.
- There is no per-user rate limit on minting links. The ceiling limits use, not
  link creation.
