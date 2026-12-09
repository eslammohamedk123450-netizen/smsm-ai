# The agent's head

Five stages the agent thinks with, and one rule about when it acts, all of them separate modules
rather than one large prompt. Each stage has a typed input and output, at most one model call, a
bound the code enforces, and something a person can look at.

The point of splitting them is not tidiness. A single prompt cannot be tested per stage, cannot be
bounded per stage, and cannot be reviewed by anyone who did not write it. Here each stage can be
held to its own contract by its own test, with a scripted model and no provider.

| Stage | Module | In | Out | Model calls | What a person sees |
| --- | --- | --- | --- | --- | --- |
| Thinking | `agent/thinking.ts` | the request, the history | a working note: what is known, what is missing, what a read would settle, what a good result looks like | 1 | "بفكر في الطلب" then "محتاج أعرف منك كذا" or "هبدأ" |
| Organising | `agent/organising.ts` | the request, the note | tasks with what depends on what, in order, and what may run in parallel | 1 (in the composer) | "قسّمت الشغل لـ 4 خطوات، أولها كذا" |
| Planning | `agent/planning.ts` | the tasks, the live skills | steps with a live skill per task, and one revision when a step fails | 1 (+1 in the loop) | "بختار الخطوات اللي هتنفّذ" |
| Acting | `agent/staged_loop.ts` | the steps | a ledger of observations, behind the boundary | 0 | "ببدأ أنفّذ" then one line per step |
| Review | `agent/review.ts` | the answer, the note's `done`, the ledger | pass, or what is wrong with it, and one rewrite | 1 (+1 rewrite) | "براجع الرد قبل ما أبعته" |
| Coordinating | `agent/coordinating.ts` | the organised tasks, what may run together | worker results merged in the plan's order | 0 | "بشغّل المهام اللي ينفع مع بعض" |

Every stage is also usable alone: each module takes a typed input and returns a typed result, and
none of them imports another stage. `head.ts` is the only file that knows the order.

## The boundary, in code

`agent/boundary.ts` decides, per step, one of three things:

- `act` - his own data, read only, or a write that reaches nobody and can be undone from here.
- `prepare_then_ask` - anything that reaches another person, or writes into his account. The agent
  prepares the exact artifact and stops; the step runs only on a permission that names that artifact.
- `hand_back` - spending, credentials, account settings, standing access for someone else, or
  anything with no execution path at all.

The rule he stressed is two facts in that file, not a sentence in a prompt: a step that reaches
another person is never `act` whatever a family declares, and a send is only reachable when the
artifact exists from an earlier turn *and* the permission names it. `crossUserVerdict` refuses a
send in the turn that prepared it.

Fail closed everywhere: an unknown audience is another person, a missing declaration needs
permission, and a missing path is a hand-back.

## The composer

`agent/head.ts` runs the five stages in one turn. It owns the order, one budget shared by every
stage, and one step stream; it owns no prompt of its own beyond what each stage needs, and it never
calls a skill itself - the loop does, behind the boundary and the permission gate.

| Bound | Value | What happens when it is reached |
| --- | --- | --- |
| `modelCalls` | 6 | the stage that needed the call fails in words; nothing further is planned or run |
| `actions` | 6 | shared across workers, each worker gets its share and the loop's own cap still applies |
| `wallClockMs` | 75s | the turn stops where it is and says what was not done |
| `waves` | 2 | workers run two rounds at most; anything left is named in the answer as not done |

Four rules the composer enforces in code rather than in a prompt:

1. **A question is asked before anything runs.** The thinking stage's note decides it: a gap only he
   can close stops the turn with his question and no skill call. A gap the agent can decide is not a
   question - it is stated and the turn goes on.
2. **A failed stage is a failed turn.** Organising or planning that breaks or produces something
   invalid ends the turn with its own words and nothing run. No stage falls back to a looser path.
3. **A partial turn cannot report success.** Work that was organised and then never planned, or left
   over after the waves, makes the status `failed` whatever the workers said about their own part,
   and the answer names the work that did not happen.
4. **Review may rewrite once, and only on an answered turn.** A failed turn is never rewritten into a
   success; the facts come first and are fixed from the ledger, and the model's judgement is only
   asked when the note has `done` criteria to judge against.

`head_demo.ts` prints what a turn looks like to the person - the collapsed rows, the same stream
opened, the answer, and the stage table - from a scripted model with no provider:

```
deno run --no-lock --node-modules-dir=none --allow-all head_demo.ts
```

## Status

Built, tested and wired: the boundary, thinking, organising, planning, review, coordinating, the
step stream (`agent/steps.ts`, `docs/agent-steps.md`), the composer that runs them in order
(`agent/head.ts`), and the router path that runs it (`agent/staged_turn.ts`). `agent/head_test.ts`
holds each stage's contract and the composer's four rules to a scripted model;
`agent/staged_turn_test.ts` holds the wiring, the reservation and the fallback; `agent/head_demo.ts`
is the same path with a person-readable output.

Wired into the router: `staged_turn.ts` runs the head, so with `STAGED_LOOP_USERS` naming an account
the turn is the five stages, and the loop is the engine inside it. `runStagedTurnWithLoop` is the same
turn without the head, kept runnable and tested, so going back is one line and not a rewrite.

## What a turn costs, and what we learn from it

The cap is one number. `HEAD_CAPS.modelCalls` is the ceiling, `HEAD_CALL_MAX_TOKENS` is the per-call
completion ceiling, and the billing hold is `modelCalls x HEAD_CALL_MAX_TOKENS` output plus
`modelCalls x PROMPT_TOKENS_PER_CALL` input. Raising the cap is one line, and the hold follows it
instead of a second constant being remembered.

Six is deliberate for now: one usable model on a single key that already rate-limits, so a ten-call
turn is a turn that can die halfway on quota. Six covers the five stages, one report per worker and
the single review rewrite.

Every turn logs one line for us, not for him: the real model calls it spent, the cap it ran under,
the actions it took, the wall clock, and how each stage ended:

```
{"head":"turn","status":"answered","model_calls":5,"model_cap":6,"actions":1,"ms":812,
 "stages":"thinking:ok,organising:ok,planning:ok,coordinating:ok,acting:ok,review:ok","steps":7}
```

That line is how the ceiling gets raised: on what turns actually cost, not on what the ceiling
allows. The steps travel to the screen in the turn's response as `staged_steps` (six rows and a
count); the detail behind a row stays on the server.

## Where the site builder sits

`design.website` is in the registry but catalog-only: its Studio dependency (its own tables, bucket
and metering) is not mapped on this platform yet, so the loop cannot call it. The order that works is
this head first, because building a site is a multi-step job with dependencies - content, layout,
build, deploy - which is exactly what organising and planning are for. When the site builder lands as
a family skill with its own allowlist, the head plans it and the boundary still stops at the
confirmation. Nothing about the site builder is faked to get there, and it comes after the composer
so the composer is not shaped around one family.
