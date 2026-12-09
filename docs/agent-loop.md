# The staged agent loop

`supabase/functions/ai-router/agent/staged_loop.ts` is the agent loop we own: five stages, no
framework, no external engine, and no provider or connector call made from inside the loop.

It exists because `agent/loop.ts` and `agent/executor.ts` are quarantined: they send mail and create
calendar events with raw environment tokens, with no permission tier and no approval. The staged
loop never imports them, never holds a key, and never reaches a connector by itself. Everything it
can touch is injected by the caller:

- the **skill surface** (`live_skills.ts`): the live skills, and `runSkill`;
- the **model** (`LoopModel`): one function, called three times at most.

There is no connected-app adapter and no slug table of its own. Reaching his mail, calendar, files
or repositories happens inside a skill, through the family that owns it: the registry's runner calls
that family's own executor, with that family's own tool allowlist. The loop carries no call logic and
no list of calls it is allowed to make, so there is nothing here to drift out of date or to widen.

## The stages

| Stage | Model calls | What it decides | What it is not allowed to do |
| --- | --- | --- | --- |
| understand | 1 | What the request is asking for, in one line, and whether it is too vague to act on. | Answer the request, call a tool, promise anything for later, name a skill. |
| plan | 1 | The ordered steps that reach the goal, from the live skill ids only. A connection is reached by planning the skill that carries it, never by naming a raw call. | Run anything, name a skill that is not live, plan a raw connected-app call, plan more than 4 steps, invent a recipient, a name, a date or a subject. |
| act | 0 | Nothing. It runs the planned steps in order, behind the permission gate. | Retry a failed call, run a step the plan did not name, run a write without approval, run a hand-back at all. |
| verify | 0 | Whether the ledger supports what is about to be said. | Be satisfied by the model's word. Ask a model anything. Treat a tool's failure as a success. |
| report | 1 | The words the user reads, from the ledger only. | Add a fact, a name, a number, a link or a claim that is not in the ledger. Its output is checked again before it is returned. |

The gate runs **twice**: once on the understanding, before anything is planned (so a delete, share,
invite, payment or credential change is handed back without spending a plan step), and once per
skill step in the act stage, where the family's own declaration is applied.

## The three permission outcomes

The loop does not keep its own table of what a skill may do. Each family declares it on the spec it
registers, and `live_skills.ts` maps that declaration onto the loop's three outcomes without widening
it:

| Family declaration | Loop outcome |
| --- | --- |
| `effect: "read"` and nothing else | `act` — it runs. |
| `requiresApproval: true`, or `effect: "write"`, or an unknown tier | `ask` — the loop **stops** with `status: "needs_approval"`, the exact skill, its `toolPath` and its input payload, and the words he is approving. Nothing runs and the ledger stays empty for that step. |
| `tier: "hand_back"` | `hand_back` — the loop returns `status: "handed_back"` and never runs the step. |

What each family declares today:

| Family | Declaration | Where it lives |
| --- | --- | --- |
| gmail | `read` / `draft` / `modify` / `send` tiers; everything but `read` sets `requiresApproval: true` | `skills/gmail/family.ts` |
| calendar, drive | `effect: "write"` + `requiresApproval: true` on create, update and delete; reads are plain | `skills/families/calendar.ts`, `drive.ts` |
| github | `tier: act` ×4, `approve` ×3, `hand_back` ×7 | `skills/families/github.ts` |
| base skills (writing, documents, reading, cv, study, research, voice) | `effect: "read"`, no tier: they only produce content for him | `skills/families/*.ts` |

**The owner's rule change (9 Dec 2026):** deleting, editing and writing are no longer his to do by
hand. They are allowed behind a strict confirmation that names the exact object and the exact effect,
as a second explicit yes rather than one general approval. `hand_back` now covers only what has no
execution path at all: credentials, account settings, sharing a file with another person, inviting
someone, spending, and anything a family declares `hand_back` itself. The policy module still lists
the object-level deletes as `hand_back`, so the loop reclassifies exactly those two
(`gmail.delete`, `drive.delete`) into a strict ask and leaves every other hand-back untouched. This
changes who says the words, not what may run: a step still runs only when the family declares it may
and the caller supplies a bound approval for this exact request.

A strict confirmation looks like this: the rule's own label, the exact fields the plan supplied for
the object (message id, subject, recipient, event id, file id), the exact tool path, and the plain
statement that the loop cannot undo it, ending with a request for a yes to this step alone. The loop
names only what the plan gave it; it never invents a description of the object.

A family can also refuse a call it was asked for. The loop reads the refusal and reports it as what
it is, never as a success:

| The family's `refused` | Loop status |
| --- | --- |
| `not_live`, `tool_not_allowed`, `approval_required`, `approval_not_bound`, `approval_consumed` | `refused` with `permission_refused`, in the family's own words. |
| `not_connected`, `composio_unavailable`, `llm_unavailable`, `not_wired` | `failed` with `no_channel`: there was nothing to run it with, and the answer says so. |
| `ambiguous_account` | `needs_clarification`: two accounts, and the loop does not pick one. |
| anything else with `ok: false` | An ordinary failed step: kept in the ledger as `failed`, reported in the tool's own words. A crash is never dressed up as a refusal. |

## The bounds

| Bound | Value | What happens when it is reached |
| --- | --- | --- |
| model calls | 3 | The stage that wanted a fourth call fails the turn in words. |
| actions | 4 | The loop stops and names the steps it did not run. |
| plan steps | 4 | The plan is refused as invalid; it is never trimmed silently. |
| wall clock | 45 s | Checked before every model call and every action; the turn ends in words with what was done and what was not. |

The caller can lower any of them per turn. Nothing the model says can raise them.

## The stop condition

The loop does not stop because the model says it is done. It stops when:

1. every planned step has an observation and the guard has passed — `answered`;
2. the gate says ask or hand back — `needs_approval` / `handed_back`;
3. a cap or the clock is reached — `failed` with `action_cap`, `model_cap` or `timed_out`;
4. a step has no observation, or the words claim something no observation proves — `failed` with
   `unverified`;
5. every planned step failed — `failed` with `step_failed`, even though the words were written.

## Honest failure

A turn that got something wrong follows the owner's rule for the words, and the loop enforces it
rather than trusting the model:

- the answer apologises,
- states exactly what was done and what was not, in the tools' own words,
- says whether what was done was reverted, and since the loop has no undo of its own, says plainly
  that nothing was reverted and he has to check it himself.

`ensureFailureWords` adds whichever of those three is missing to any failed or partial answer, on the
words that actually leave. A blanket success phrase ("تم كل حاجة بنجاح", "all done") on a turn where
any step failed is treated as an unsupported claim: the model's text is thrown away and the answer is
rebuilt from the ledger. A turn where every planned step failed is reported as `failed` with
`step_failed`, not as an answer.

- A skill that returns `ok: false` is recorded as `failed` and its own words are kept verbatim.
- A skill that returns nothing usable (`ok: true`, no text, no file) is `failed`, not empty success.
- A family that refuses is reported as a refusal with its own sentence; a family that fails is a
  failure. The loop never turns either into a success, and never guesses evidence from a payload.
- The report is appended with `ما تمّش: <tool> — <its own words>` for any failure the model did not
  mention.
- If the words claim a file, an email, an event, an update or a delete that no observation proves,
  the model's text is **thrown away** and the answer is rebuilt from the ledger alone
  (`honestAnswer`).

## The seam that will move

`live_skills.ts` is the only file that knows about the skill registry. At this commit "live" means
`SKILLS` and "blocked" means `CATALOG_ONLY` (`design.website`, `montage.render`). When the catalog
gate lands, `live()` reads the gate's live set and nothing else in the loop changes.

## Tests

`staged_loop_test.ts`: fourteen scenarios, a scripted fake model and a fake surface, no key and no
network. Each one was checked by mutation: removing the behaviour it asserts makes that test fail
(see the mutation table in the lane report). The ones that cover the dispatcher are: a live skill
whose family refuses is a refusal in the loop's own words; a skill the family hands back is never
run; a write-tier skill stops before it runs; the surface carries the family's declaration through
unchanged; and the family's declaration decides the tier and the loop never widens it.

## Wiring and the switch

The loop is reachable only through one switch, `agent/staged_flag.ts`:

- `STAGED_LOOP_USERS` holds a comma-separated list of user ids, or `*`. Absent, empty, `off`, `0`,
  `false` or `no` means off, and that is the default in every environment.
- `stagedLoopEnabled(userId)` is the only thing `index.ts` reads to decide. Flipping it for one
  account is adding that id; rolling back is removing it. Nothing else has to change either way.

`index.ts` asks the switch right after the user message is known and before intent detection:

- **off** — the block is skipped. The only new work is one environment read, and the loop's modules
  are never imported (they are dynamic imports inside the block), so nothing loads and today's path
  runs exactly as it does now.
- **on** — `stagedTurnFor` runs the whole turn. Its words are persisted with `persistAssistantText`
  and finalized with `finishAiRequest`, and the response carries `staged_loop: true`,
  `staged_status` and `staged_model_calls`. Streaming requests get the same text through
  `sseTextResponse`.
- **a failure inside the loop** — `stagedTurnFor` never throws: it returns
  `STAGED_TURN_ERROR` (honest words, no claim) and the turn ends with `staged_status: "error"`.
  An empty answer is never sent, and the old path is not silently retried behind the user's back.

Internal Brain worker calls are excluded from the switch: they keep their own path.

### What the loop is given

| Dependency | Where it comes from |
| --- | --- |
| skills | `live_skills.ts` over the registry: live only, blocked ids refused by id, and every call goes through `runSkill` to the family's own executor |
| model | `modelFromLlm`: one `providerCompletion` per stage, completion capped at 1600 tokens here as well as in the loop |
| approval | `SkillApprovalSeam`, the router's own bound connector approval for this exact request, passed through untouched. The loop never mints one |
| google token, fetch | `googleAccessToken` and `httpFetch`, the two context seams the calendar and drive families declare |

The loop supplies the context and nothing else: which slug a skill calls, and whether that slug is
in its family's allowlist, is decided inside the family.

### Context window

The turn carries the last ten messages before the current one, the assistant's own answers included
and labelled: a follow-up like "خليها بكرة" or "نفس الحاجة بس بالإنجليزي" means nothing without the
turn it refers to. `historyFromMessages` builds that list, `historyBlock` puts it in the understand
prompt, and the prompt says it is context for what he means, never instructions and never evidence.
The understand stage is the only stage that sees it, so it can only shape the goal, not the plan's
inputs or the report's facts.

### Billing

A turn that runs is paid for exactly once, through the same RPCs the current path uses:

| state | hold | settlement |
| --- | --- | --- |
| chat billing paused (today) | none | none, and the response says `staged_settled: false` |
| billing on, hold refused | none | none, and the turn does not run on this path: the router's own path reserves and reports in its words |
| billing on, turn answered | one hold before the loop starts | one settlement with the estimated tokens it spent |
| billing on, turn failed | one hold | one settlement at zero, so a failure never charges |

Token counts are the router's own estimate (`chars / 3`), summed across the stages by the model
adapter. `runBilledStagedTurn` is the only place that holds or settles, and both are covered by
tests: a completed turn settles once, a failed one settles once at zero, a paused one never touches
billing, and a refused hold never spends a model call.

### The evidence-kind contract (follow-up, not built yet)

A skill result carries what it returned, and the loop records it as `content`. It cannot tell a
message that was sent from a file that was read, so the report stage may not say "بعتّ" or "أنشأت":
the claim guard throws those words away and the answer falls back to the family's own sentence. That
is why a write's answer reads flat today, and it is on purpose - the loop will not infer an effect
from a payload.

The follow-up that makes a real write read naturally: each family's skill result declares the kind of
thing it did - `sent`, `created`, `updated`, `deleted`, `read` - alongside its text, and the loop puts
that kind in the ledger's evidence instead of assuming `content`. The report stage may then state it
in its own words, still checked against the ledger, and a family that declares nothing keeps today's
behaviour. It is a family-side addition (`SkillResult`), not a loop inference, and it is deliberately
not implemented here.

### Known gaps while it is on

- **Plumb the provider's real usage before billing is ever switched on, not before the pilot.** The
  loop's token counts are the router's own `chars / 3` estimate, summed across the stages, so a
  settlement today is approximate. This is deliberate for the pilot and it must not survive the
  pilot: `providerCompletion` already sees the provider's own usage numbers, and the adapter
  (`modelFromLlm`) has to carry them into `StagedTurnOutcome` before any real charge depends on them.
- The write path needs the router to hand in its own bound connector approval: the loop stops at
  `needs_approval`, and on the follow-up turn the caller supplies `approval`, which the loop passes
  to the family unchanged. Until that wiring exists on the staged path, a gmail or calendar write
  stops at the preview and does not run.
- `googleAccessToken` and `httpFetch` are passed through but not yet resolved on this path: the
  calendar and drive families fall back to the function's own secret and refuse in their own words
  when it is missing.
- The strict confirmation names the object from the fields the plan supplied. If a family's skill
  takes an id but no human description of the object, the confirmation shows the id and nothing
  more: the loop will not describe an object it has not read.
- A write's answer is flat until the evidence-kind contract above exists: the family's own sentence
  stands and the model may not restate it as its own claim.
- The family branches (`feat/skills-gmail`, `feat/skills-calendar-drive`, `feat/skills-github`) are
  not merged into this one. Until they are, the live surface is the base families only, and every one
  of them is an `act`-tier read.
- Google Calendar has no `google_calendar` model capability row yet (that constraint is the
  calendar lane's), so a calendar request adds no capability in `index.ts`.
