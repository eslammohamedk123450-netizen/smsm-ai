# Provider key rotation

One provider key serves a model at a time. A cheap probe keeps it honest, and a
quota, auth, rate-limit or malformed-answer failure moves the pointer to the next
key assigned to that model, without anyone touching the app.

## The pieces

| Piece | Where | What it does |
| --- | --- | --- |
| Registry | `ai_provider_keys` | One row per key: provider, label, the models it may serve, priority, health. The value itself is only in Supabase Vault; the row keeps the vault id. |
| Live pointer | `ai_provider_key_live` | One row per (provider, model): the key that is serving that model right now, and since when. |
| History | `ai_provider_key_events` | Every probe, failure, switch, manual change and exhausted chain, with the reason. Redacted before it is written. |
| Policy | `supabase/functions/_shared/provider_key_rotation.ts` | Which failures switch, how long a key cools down, how the chain is ordered, what a probe answer means. No I/O, so it is testable on its own. |
| Probe | `supabase/functions/provider-key-probe` | Runs every 30 minutes from pg_cron: reads each key from Vault, asks the provider for its model list, records the verdict. |
| Router hook | `supabase/functions/ai-router/provider_keys.ts` | Resolves the live key for a model, and on a key-level failure marks the key and retries the same model on the next one. |
| Owner view | `suly_provider_key_status`, `suly_provider_key_switch_log` | Which key is live for which model, when it was last probed, why it changed. Admin-only, no credentials. |

## Why the pointer is per model

The owner's rule is one key live at a time, and each key carries the models
assigned to it. A single pointer per provider cannot honour both: if key A covers
`gpt-5` and key B covers `gemini-3-pro`, one provider-wide pointer would either
serve a model with a key that is not assigned to it or leave a model with no key.
So the pointer is per (provider, model). For any one model, exactly one key is
live, and nothing fans out across keys: a key keeps serving until it fails.

## What moves the pointer

| Failure | Moves at once | Cooldown |
| --- | --- | --- |
| Quota exhausted (`insufficient_quota`, `RESOURCE_EXHAUSTED`, 402, credit exhausted) | yes | 6h |
| Key rejected (401, `invalid_api_key`, expired token) | yes | 24h |
| Rate limited (429 without a quota marker) | yes | 10m |
| Answer unusable (200 with no model list, unparseable body) | yes | 30m |
| Provider outage (5xx) | after 3 in a row | 5m |
| Network failure / timeout | after 3 in a row | 5m |
| Our own bad request, a disabled API, a protocol slip | no | none |

Three cases deliberately do **not** switch, because switching would spend the
whole chain on a problem that is not the key's: a provider-wide outage, a bug in
our request, and a model that answered but not in the format we parse.

## Recovery

A key is never re-enabled by hand after a quota reset. The prober keeps probing
cooled-down keys; a passing probe clears the status and the cooldown, and the key
becomes eligible again. It does not take the pointer back: the live key keeps
serving until it fails, so the chain does not flap between two healthy keys.

When every key for a model is out, the pointer is set to null and a
`chain_exhausted` event is written. The router reports the provider as
unavailable for that model instead of retrying a dead credential, and the admin
screen shows which model lost its last key.

## Registering a key

Keys are added through `suly_admin_register_provider_key`, which writes the value
straight into Vault and keeps only the vault id:

```sql
select public.suly_admin_register_provider_key(
  '<admin user id>',
  12,                                   -- ai_providers.id
  'جيميل ١',                            -- label, unique per provider
  'provider.five@example.com',                    -- account hint, no secret
  '<the provider key>',
  array['gpt-5', 'gpt-5-mini'],         -- models this key may serve; empty = all
  10                                    -- priority, lower serves first
);
```

Registering the same label again updates the value in place and resets the health
state, which is how a rotated key is replaced.

## Guardrails

- The key value exists only in Vault. No registry column holds a credential, and
  a regression test fails if one appears.
- `suly_service_get_active_provider_key`, `suly_service_get_provider_key_secret`
  and the admin functions are `service_role` only. `anon` has no privilege on any
  of the tables.
- Anything stored in the event log passes through `redactSecrets` first, which
  strips `sk-`, `AIza`, `gsk_`, `xai-` and `Bearer` forms plus the exact key being
  probed. Errors keep a code and a short detail, never a provider body.
- The probe endpoint refuses non-HTTPS and internal hosts, and sends the key only
  to the provider's own base URL.
- A provider with no registry rows keeps its single legacy key. Nothing changes
  for a provider until its first key is registered.

## Tests

- `supabase/functions/_shared/provider_key_rotation.test.mjs` proves the policy:
  classification of each provider answer, chain order, model mapping, cooldown,
  exhaustion, redaction, and the probe request shape.
  Run with `node --experimental-strip-types --test supabase/functions/_shared/provider_key_rotation.test.mjs`.
- `supabase/tests/provider_key_rotation_regression.sql` proves the database side:
  privileges, one pointer per model, the switch being written down, the exhausted
  chain, recovery on a passing probe, and the owner view.
