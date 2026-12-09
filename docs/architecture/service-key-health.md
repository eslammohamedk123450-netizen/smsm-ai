# Service key health: two lists, free probes, one signal

Status: applied to the live project and deployed as `service-key-health-check`
on 2026-12-09/10 EET.

The owner's requirement, in his words: test every key without consuming
anything; a key that comes back broken is parked aside; keep one list of working
keys and one list of stopped ones; functions that test the working ones and
functions that test the stopped ones; the moment something broken becomes
healthy, raise a positive signal and move it back.

## What a probe is

One request per key, chosen so the provider answers without charging for it:

| service | probe | why it is free |
| --- | --- | --- |
| agnes, anoman, groq, packetai | `GET /v1/models` | model list, no tokens |
| gemini | `GET /v1beta/models` | model list, no tokens |
| openrouter | `GET /api/v1/key` | key metadata, no tokens |
| deepgram | `GET /v1/projects` | project list, no audio minutes |
| assemblyai | `GET /v2/account` | account read |
| elevenlabs | `GET /v1/user` | account read, no characters |
| speechify | `GET /v1/voices` | voice list, no audio |
| rime | `GET /v1/voices` | answers `400 request body is required` only after it accepts the key |
| gladia | `GET /v2/pre-recorded?limit=1` | job list, no minutes |
| speechmatics | `GET /v2/jobs` | job list, no minutes |
| supadata | `GET /v1/health` | 401 without the key, 200 with it |
| firecrawl | `GET /v1/team/credit-usage` | credit read |
| exa | `POST /search {}` | an empty body fails validation before any search or credit |
| serper | `POST /search {}` | no query means no search and no credits |
| tavily | `GET /usage` | usage read |
| voyage | `POST /v1/embeddings {}` | empty body is rejected before any text is embedded |
| pinecone | `GET /indexes` | control-plane list |
| imagekit | `GET /v1/files?limit=1` | file list, no transformation units |
| pixabay | `GET /api/?q=test` | free API |
| veryfi | `GET /api/v8/partner/documents/` | malformed query is rejected after the credential is checked |
| uptimerobot | `POST /v2/getAccountDetails` | account read |
| betterstack | `GET /api/v2/monitors` | monitor list |
| resend | `POST /emails {}` | empty send fails validation (`422 missing to`); nothing is sent |
| tigris | signed S3 `ListBuckets` | lists bucket names, stores and transfers nothing |

Never: a completion, a transcription, a generation, an email, an upload.

A service with no free probe is not polled. It goes on the third list,
"cannot be watched for free", with the reason stored per row. Today that is
`openverse` (needs no key at all, so there is nothing to check) and
`qa_e2e_key` (a test key with no provider).

## What decides a verdict

- `ok` or `restricted` → **working**. `restricted` exists because a narrow key
  must not be scored dead: `resend-solina` is send-only and answers
  `401 "This API key is restricted to only send emails"` on a management read.
- `auth_failed`, `quota_exhausted`, `no_value` → **stopped**, with a reason.
- `probe_undefined` → **cannot be watched for free**.
- `unreachable`, `provider_error`, `rate_limited` → **inconclusive**: the
  verdict stays where it was and the probe is retried next cycle. A Cloudflare
  page, a timeout or a 5xx is never a dead key.

A `stopped → working` transition writes a `recovered` event and appends the slot
to one open notice per person, so a sweep that finds three recoveries produces
one message listing three, not three messages.

## Cadence and cost

`service_key_health_settings` holds the cadence: working keys every **360**
minutes, stopped keys every **15** minutes, at most **12** probes per run, four
at a time. `pg_cron` fires the sweep every five minutes and only asks which keys
are due. Both intervals are configurable; nothing polls per second.

A full sweep of the owner's 31 slots is 31 free requests and **zero** spend. The
probe never touches `uses_count`, so a health check cannot eat a key's ceiling.

## Where the value lives

The value is read inside `suly_service_get_key_health_secret`, a service-role
function that returns it only to the probe. No client role can execute it, no
column of these tables can hold a credential, and the value is redacted from any
note before it is stored.

## Tables and calls

- `service_key_health` — one row per vault slot: service, account label, list,
  last check, last answer, why stopped, next check.
- `service_key_health_events` — append-only trail (`probe_ok`, `probe_failed`,
  `stopped`, `recovered`, `unwatchable`, `probe_inconclusive`).
- `service_key_health_notices` — the batched recovery signal, claimed once by a
  sender (`suly_service_claim_recovery_notices`).
- Client RPCs: `suly_key_health_lists`, `suly_key_health_recent_events`,
  `suly_key_health_pending_notices`, `suly_key_health_check_now`.
- Screen: `apps/mobile/app/(protected)/key-health.tsx`, linked from the vault.

## Known gaps

- Recovery reaches the app as a banner. Putting it on the owner's phone needs a
  sender that calls `suly_service_claim_recovery_notices`; the notice is already
  batched for exactly that.
- A rotated secret keeps the row where it was and is re-checked at once, which
  is what lets a replaced stopped key produce the `recovered` event.
