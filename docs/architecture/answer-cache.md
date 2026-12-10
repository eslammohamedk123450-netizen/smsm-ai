# The answer cache, in front of the models

The owner's order (Dec 10 02:11): *"a full cache for the entire app, cache in
front of the models, a cache that saves requests, saves consumption."*

This document describes the cache that was built for it, what it can safely
hold, what it refuses, and how its savings are measured.

## Where it sits

`supabase/functions/ai-router/index.ts` is the one door every text-model call in
the app walks through: plain chat from the app, the agent loop, and the queued
Brain worker (through the internal brain key). The cache is checked at that door,
before any provider is called, so every feature inherits it instead of each
feature growing its own. The rules live in
`supabase/functions/_shared/answer_cache.ts`; the storage and the numbers live in
`supabase/migrations/20261210110000_answer_cache.sql`.

A hit returns before the model race starts: no provider request, no tokens, and
the credit reservation is settled at zero, exactly like the old semantic cache
path. A miss costs one indexed lookup.

## The three rules, and how each one is enforced

**1. No crossing between people.** The account id is part of both hashes, the
stored row carries `scope = 'user'` with a non-null `user_id`, and the lookup
function takes the user id as a required argument and filters on it. A cached
answer can only be returned to the account that produced it. There is no global
branch in the cache path at all, so the first version saves nothing across
people. That is deliberate: sharing answers between accounts is a product
decision nobody has made.

**2. Never a turn that changed something.** Two independent gates:

- Before storing: the turn must have completed, no tool may have run, no file
  may have been produced, and the answer must not be truncated or a failure.
  The store function also refuses `tools_ran = true` in the metadata, and the
  lookup function never returns such a row.
- Before serving: the question is checked against a list of live-state markers
  (inbox, mail, messages, balance, price, exchange rate, calendar, appointments,
  today / now / latest, news, search, links, weather, orders and delivery, the
  person's vault) plus file, image and video requests. Any match refuses the
  whole request, so it is neither served nor stored.

**3. It has to be measured.** Every decision writes one row to
`ai_cache_events` (layer, outcome, reason, mode, model, tokens avoided, latency).
`ai_cache_savings` aggregates them per day into `requests_avoided`,
`tokens_saved`, and `agent_steps_equivalent` (tokens ÷ 2545, the measured input
tokens per agent step).

## What it cannot safely hold

- **Live state.** Anything about an inbox, balance, price, calendar, news, a
  link, the weather or "now". A stale answer there is worse than no cache.
- **Anything with a side effect.** A turn that ran a tool, produced a file, sent
  a message, booked, paid or deleted is never stored, and never served.
- **Answers that depend on the earlier conversation.** Short questions and
  follow-ups ("كمّل", "and the second one?") are refused.
- **Anything with an attachment.** Images, PDFs, video and connector reads are
  refused, because the answer belongs to the attached material.
- **Across accounts.** By design, today.
- **Across a system-prompt change.** The context hash covers the system prompt,
  the mode and the routing, so a change in how the assistant was told to behave
  invalidates reuse instead of outliving it.
- **Forever.** A chat answer lives 24 hours, an agent answer 6 hours, and
  `suly_answer_cache_purge()` drops expired rows.

The semantic layer (near-duplicate questions) is wired but only runs when an
embedding is already in hand. Today the two registered providers are `gemini`
and `openai_compatible`, and the embedding path accepts `openai`, `openrouter`
and `custom`, so no embedding is produced and only the exact layer runs. When an
embedding provider is registered the semantic layer starts working with no code
change.

## The stable prefix, and the two calls this removes

A provider that caches a prompt prefix only does so when the bytes at the front
of the request never change. The agent planner used to build its system message
per step, with the step number, the evidence digest and the clock inside it, so
every step invalidated the whole prefix. The policy is now one constant system
message, and everything that varies by step is appended as a single trailing
user message.

Measured by rendering the real request for a real question and comparing the
byte-identical leading characters between consecutive steps
(`/tmp/measure_prefix2.ts`, tools from `getAgentTools({})`):

| | step 0 to 1 | step 1 to 2 |
| --- | --- | --- |
| before | 5,016 / 7,269 chars (69.0%) | 6,310 / 9,579 chars (65.9%) |
| after | 5,874 / 7,297 chars (80.5%) | 9,129 / 9,607 chars (95.0%) |

The policy message itself is now 5,800 characters and byte-identical across
steps, where it used to grow from 7,196 to 7,551.

Honest limit: the discount is not visible on this account. Two identical
9,751-character prompts sent to the working Gemini key returned 1,813 and 1,815
prompt tokens with no `cached_tokens` field and no price change. The layout is
now correct for a provider that offers prefix caching; the saving from it cannot
be claimed until a provider reports it.

The summarizer was a second model call over the planner's own finished draft.
Measured on the same question with the same model and the same evidence
(`/tmp/ab_summarizer.ts`, two questions, three calls each):

- Case 1 (dollar price): the rewrite returned the draft byte for byte, 92 chars
  both, dialect 0 per 100 words both, reviewer approved both, verdict "equal".
  Cost of the extra call: 355 prompt + 39 completion tokens.
- Case 2 (three news points): the rewrite returned 250 chars against the draft's
  260 and dropped the date the answer was required to name ("10 ديسمبر 2026").
  Cost: 568 prompt + 97 completion tokens.

On the recorded traffic (`suly_message_model_log`, Dec 10) the two turns that ran
the summarizer spent 19,246 ms and 29,403 ms in it, against 42,250 ms and 44,939 ms
in the agent call itself: 31% and 40% of the turn's model time, on the same model,
for a rewrite that came back the same or worse. Average summarizer call: 24,325 ms.

So the second call either repeats the draft or makes it slightly worse. The
summarizer now runs only when the draft is not a finished prose answer: empty,
under 20 characters, over 4,000 characters, or still JSON or a fenced block
(`_shared/draft_ready.ts`). The reviewer stays the quality gate, and its bounded
revision still uses the summarizer pool, so the safety net is unchanged. On a
tool-using turn that is three model calls instead of four, about 400 to 700
tokens lighter, and the reviewer can still spend a fourth call if it asks for a
revision.

## Never a refusal, never a failure

`canStoreAnswer` refuses an answer that opens with a refusal or carries failure
wording (`answerLooksLikeRefusalOrFailure`). A permission refusal and an error
both arrive as a clean completed turn with no tool run, so every other gate
would have stored them and replayed the same refusal to the same account for the
whole TTL, long after the reason for it went away. The check looks at the
opening 240 characters for a refusal, because a refusal leads with the refusal,
and at the whole answer for failure wording.

## Numbers

**Before** (measured on the live project, Dec 10):

- `ai_response_cache`: 0 rows, 0 hits. The cache had never stored or served
  anything.
- Plain chat skipped the cache entirely: `basicChatOnly` is true for every chat
  turn, and the old gate excluded it, along with agent mode. In practice the
  cache did not run at all.
- 96 user asks on record (two accounts, all Dec 9), 135 provider attempts.

**After** (the gate replayed over those same 96 asks by
`scripts/answer_cache_bench.ts`):

- 25 asks eligible, 71 refused (57 live state, 8 too short, 6 context-only).
- 3 requests avoided, 3.1% of asks, 7,635 input tokens saved (3 agent steps at
  2545 tokens each).

That is a small number because the recorded traffic is dominated by exactly the
things the cache must refuse: file and image generation, vault listings, live
prices, news links. The structural saving is that a repeated informational
question now costs nothing, and the number will move with real usage rather than
with this test traffic. Read the live figure from `ai_cache_savings`.

## Deploying

Migration first, then the function. The function is safe in either order: if the
cache objects are missing, the first call marks the cache unavailable for five
minutes and the function behaves exactly as it did before (a miss, no noise, no
added latency).

Rollback is in the footer of the migration. The entries the cache wrote are
`ai_response_cache` rows with `scope = 'user'` and `metadata ? 'cache_version'`.
