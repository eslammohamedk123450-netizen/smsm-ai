# The staged agent loop

`supabase/functions/ai-router/agent/staged_loop.ts` is the agent loop we own: five stages, no
framework, no external engine, and no provider or connector call made from inside the loop.

It exists because `agent/loop.ts` and `agent/executor.ts` are quarantined: they send mail and create
calendar events with raw environment tokens, with no permission tier and no approval. The staged
loop never imports them, never holds a key, and never reaches a connector by itself. Everything it
can touch is injected by the caller:

- the **skill surface** (`live_skills.ts`): the live skills, and `runSkill`;
- the **model** (`LoopModel`): one function, called three times at most;
- the **connected-app call**: the reviewed, slug-scoped path, when it exists.

## The stages

| Stage | Model calls | What it decides | What it is not allowed to do |
| --- | --- | --- | --- |
| understand | 1 | What the request is asking for, in one line, and whether it is too vague to act on. | Answer the request, call a tool, promise anything for later, name a skill. |
| plan | 1 | The ordered steps that reach the goal, from the live skill ids and the connected-app integrations the request named. | Run anything, name a skill that is not live, name an integration that is not connected, plan more than 4 steps, invent a recipient, a name, a date or a subject. |
| act | 0 | Nothing. It runs the planned steps in order, behind the permission gate. | Retry a failed call, run a step the plan did not name, run a write without approval, run a hand-back at all. |
| verify | 0 | Whether the ledger supports what is about to be said. | Be satisfied by the model's word. Ask a model anything. Treat a tool's failure as a success. |
| report | 1 | The words the user reads, from the ledger only. | Add a fact, a name, a number, a link or a claim that is not in the ledger. Its output is checked again before it is returned. |

The gate runs **twice**: once on the understanding, before anything is planned (so a delete, share,
invite, payment or credential change is handed back without spending a plan step), and once per
connected-app step in the act stage, where the approval state is read.

## The three permission outcomes

Every connected-app step goes through `_shared/integration_policy.ts`:

- `act` — a read of his own data. It runs.
- `ask` — anything that writes, sends or creates. The loop **stops** and returns
  `status: "needs_approval"` with the exact integration, tool and input payload, and the words he is
  approving. Nothing is executed, and the ledger stays empty for that step.
- `hand_back` — delete, share, invite, spend, or a settings or credential change. The loop returns
  `status: "handed_back"` with the policy's own steps for him, and never calls a tool.

A write the policy cannot classify never runs: it comes back as `status: "refused"`.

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
   `unverified`.

## Honest failure

- A skill that returns `ok: false` is recorded as `failed` and its own words are kept verbatim.
- A skill that returns nothing usable (`ok: true`, no text, no file) is `failed`, not empty success.
- A connected-app reply that does not carry a recognised `{ok, evidence}` shape is a failure, not a
  success: the loop never guesses evidence from a payload.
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

`staged_loop_test.ts`: nine scenarios, a scripted fake model and a fake surface, no key and no
network. Each one was checked by mutation: removing the behaviour it asserts makes that test fail
(see the mutation table in the lane report).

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
| skills | `live_skills.ts` over the registry: live only, blocked ids refused by id |
| model | `modelFromLlm`: one `providerCompletion` per stage, completion capped at 1600 tokens here as well as in the loop |
| connected app | `composioConnectedApp` over `runComposioTool`, one reviewed slug per integration and tool |

The reviewed connected-app table today:

| integration:tool | slug | evidence it may claim |
| --- | --- | --- |
| googlecalendar:read | GOOGLECALENDAR_EVENTS_LIST | read, content |
| googlecalendar:write | GOOGLECALENDAR_CREATE_EVENT | created |
| googledrive:read | GOOGLEDRIVE_FIND_FILE | read, content |

Anything else, gmail included, is refused in words by the adapter: there is no reviewed slug to
call yet. The permission gate still runs first, so a gmail write stops at `needs_approval` rather
than reaching the adapter at all.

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

### Known gaps while it is on

- The loop's token counts are estimates, not the provider's own numbers, so a settlement is
  approximate until the adapter reports real usage.
- Google Calendar has no `google_calendar` model capability row yet (that constraint is the
  calendar lane's), so a calendar request adds no capability in `index.ts`.
