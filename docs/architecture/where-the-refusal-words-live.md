# Where the refusal words live

A refusal is written down more than once, because the surfaces that show it do not share code. This
file exists so that changing one word is a checklist and not an archaeology exercise. It is the
inventory, not the design: the design is that a person reads one sentence per situation, and the
same sentence wherever they meet it.

Written 2026-12-13, when the invite wall and the daily cap were moved onto the server.

## The eleven places

Eight pages, two sentence tables, one bot copy file.

| # | Where | What it carries |
|---|-------|-----------------|
| 1 | `marketing/solina/index.html` | `INVITE_REFUSALS`, `INVITE_PROMISE`, `INVITE_UNCHECKED`, `checkInviteNote()` |
| 2 | `marketing/solina/logins/index.html` | same block |
| 3 | `marketing/solina/people/index.html` | same block |
| 4 | `marketing/solina/invites/index.html` | same block |
| 5 | `marketing/solina/tasks/index.html` | same block |
| 6 | `marketing/solina/memory/index.html` | same block |
| 7 | `marketing/solina/goals/index.html` | same block |
| 8 | `marketing/solina/contributions/index.html` | same block, added last, because a code opened there used to say nothing |
| 9 | `supabase/functions/_shared/turn_failure.ts` → `OWNED_SENTENCES` | `admission_required`, `daily_quota_exceeded`, `daily_image_quota_exceeded` |
| 10 | `apps/mobile/src/lib/errors/failure-sentences.ts` → `FAILURE_SENTENCES` | the same three sentences, word for word, because the app shows them from its own table |
| 11 | `supabase/functions/telegram-webhook/copy.ts` → `copy.linkPage` | `notAdmitted()`, `admissionUnavailable()`, and the invite-page refusals |

The bot and the site read the router's code, so a code that travels with a refusal reaches them
through `sentenceForCode` and needs no fourth copy. The two copies that must match exactly are 9 and
10, and `supabase/functions/_shared/turn_failure_test.ts` fails if they ever disagree.

## What a change has to touch

- **An invite refusal** (unknown, expired, no_invites, already_member, self, used): the eight pages,
  and `copy.linkPage` if the bot's own words change with it. Nothing on the server carries these; the
  database answers a status, the page turns it into a sentence.
- **A failure sentence** (`admission_required`, `daily_quota_exceeded`, `daily_image_quota_exceeded`,
  or any other code in `OWNED_SENTENCES`): the server table and the app mirror, both of them, in the
  same commit. The test is the proof.
- **A new refusal**: add it to the table, add the app mirror, and if a page shows it, to the eight
  pages. Then run `deno test --allow-all supabase/functions/_shared/turn_failure_test.ts`.

## The rule the sentences follow

No sentence names a provider, a model, a quota, a price or a count, and none carries a Latin letter
or a digit; the test enforces all of it. A sentence that names a number goes stale the day the number
changes, and the number is a row in `app_settings`, not a constant. When the allowance is spent the
sentence says the allowance is spent and when the counter resets, and nothing else.

## Why not one file

Eight copies of one block is a smell, and the honest fix is a single script the pages import, served
with them. That is a change of its own: it touches the deploy manifest, the seven-page count the
release marker verifies, and every page's script order. Until then this list is the record, and the
pages are checked by reading this file rather than by remembering it.
