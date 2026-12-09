# Agent teams (فرق الوكلاء)

Status: prototype on `feat/agent-teams-slice`. Nothing deployed: no migration
applied, no edge function deployed, `release/v1` untouched.

The hard part of a team is not starting agents. `ai-router` already runs three
workers in parallel for a split task. The hard part is that agents sharing one
task and one balance will do the same job twice, overwrite each other, spend the
user's money on work nobody asked for, and say contradictory things to him. On
top of that, a team that comes back with five opinions instead of one finished
job has failed even if every agent did its own part well.

This document answers those problems in order, and
`supabase/functions/_shared/agent_team/` is the smallest thing that proves the
answers hold.

## 1. What an agent is

Five things, and only the first is a row:

| Part | Where it lives | Who can change it |
| --- | --- | --- |
| Identity, name, personality | `agent_team_members` (one row per personality) | the user, in his app |
| The part it owns this run | `agent_team_members.job_key` | the division step |
| Prompt | `personality` on the row, bounded to 8000 chars | the user |
| Skills | `skills` jsonb, resolved against the existing skills catalog | the user, from what exists |
| Permission scope | `tool_scopes` jsonb, must be a subset of the team's `allowedToolScopes` | narrowed only |

An agent is **not** a new runtime. A member executes through the same
`runAgentLoop`, the same `agent_tool_registry`, the same approval cards and the
same credit ledger as any other agent request. `agent_registry` stays what it is
today: the admin-owned catalog of prompt templates. A personality the user adds
is a row in `agent_team_members` that may point at a template through
`registry_id`; it can never widen a tool scope the team does not have, and
`validateDivision` refuses a member that asks for one.

## 2. Who owns a team, and why it cannot reach another user

A team belongs to exactly one `user_id`. That id is on the team, on every
member, on every run, on every claim and on every board row. Four layers hold
the boundary:

1. **Data**: RLS on all five tables is `user_id = auth.uid()`. Claims are not
   user data at all, so they have no client policy and no grant: only the
   service role touches them.
2. **Execution**: every RPC takes `p_user_id` and re-derives ownership from the
   team row inside the function (`team_not_owned` / `run_not_owned`). A member
   is looked up by `id AND team_id AND user_id`, so an id from another user's
   team simply does not resolve.
3. **Model calls**: members run with the requesting user's JWT, exactly like
   today. A team adds no credentials, so the worst a compromised member can do
   is what the user's own token already allows.
4. **Scope**: the team's `allowedToolScopes` comes from what the user has
   connected. Members may narrow it and never extend it.

The memory board in the slice is deliberately as strict as the database: a read
with the wrong `user_id` throws `TeamScopeError` instead of returning rows, and
that is a test, not a comment.

## 3. Division, then join

One task in, one finished job out. Two explicit steps, because skipping either
one produces the failure he described.

**Division.** `divideTeamWork` turns the team's task into one part per member.
It enforces, before any call is spent: team size within the limit, exactly one
part per active member (a member with no part is refused, not tolerated), no two
parts sharing a key, every part inside the team's tool scope. A planner model
can write the parts later; its output still has to pass `validateDivision`, so
the rules are the same whoever wrote the plan.

**Work.** Every part is claimed and run at the same time by the member that owns
it, each with its own brief — the team's task plus that member's part, never the
chat transcript.

**Join.** `joinTeamResults` folds the parts into one deliverable: one body, one
title, provenance as a single footer line (`شارك فيه: سلمى → research · كريم →
draft`), and a caveat naming anything missing or in conflict. The user reads a
finished job, not a pile of sections. The production join is one model call with
the same contract; the attribution footer and the missing-part caveat stay
either way, because they are what makes the result auditable.

What the user sees is only the joined result. The parts stay on the board for
when he asks "who did what".

**Review.** A team member with the reviewer role reads the joined deliverable
before anyone sees it, and refuses it if it does not meet the standard. The
checks are real and each one is something a person would send back: a price
asked for and missing, fewer points than requested, formal Arabic when the
person asked for Egyptian, a placeholder left in, a technical name leaking into
the text, a document that is simply too long. The reviewer never sees the chat,
only the request and the deliverable, and it is never given a part of the work,
so it is never checking its own output.

When the reviewer refuses, only the members who wrote the refused artifact
revise it — the researcher does not re-run because the copy had a problem — and
the revision is bounded (`maxReviewRounds`, default one). Work the reviewer
still refuses is not reported as finished: the run closes `partial` and the
person is told what is wrong in one line. A team with no reviewer says nothing
about a review it did not run.

**What the reviewer refuses.** Beyond a missing price or a missing point: a page
written in formal Arabic when Egyptian was asked for; a social post where a
service page was asked for (emoji, hashtags, "ابعت لنا"); two members writing
two different prices in one page, which is the members contradicting each other
in front of the person; and a part that never arrived at all. Each of these was
a real defect in a real run, not a hypothetical.

`docs/examples/agent-team-run/` and `docs/examples/agent-team-run-partial/` hold
two real runs: one closed with a refusal the person can read, one closed
`partial` with a member missing. Both are live model output.

**What the coordinator has to write.** A brief that says nothing about the
reader, the tone and the shape is not a brief: the member fills the gap with
whatever it feels like and the page reads like a different brand each time. So
every part must name who reads it, how it should sound (Egyptian colloquial or
formal, plain or warm) and what shape it takes. These are checked, not asked
for, and a part that also quietly changes what the person asked for (formal
Arabic when the request said colloquial) is refused for that reason. Two runs of
the same request, same standard, produced two different texts in the same voice.

**Division by the coordinator.** The division is no longer written by hand. The
coordinator reads the task and the people it has, and says what each of them
does; it returns a small JSON list and nothing else. The rules that make a
division safe do not move because a model wrote it: the result still goes
through `validateDivision`, and the coordinator cannot hand itself a part, so it
is never both the one deciding what to check and the one doing it. A division
that breaks a rule is sent back once with the reason; a second failure stops the
run before a single call is spent.

**The live path.** A member's words come from the same chat endpoint the router
calls, with the model row and the provider key the router would use
(`ai_models` → `ai_providers` → `suly_service_get_provider_api_key`). A team adds
agents without adding a second way to reach a provider, a second key to hold or
a second place to meter. The gateway is transport only.

Free models are rate limited in the real world, and the run has to survive that
honestly: a 429 or a 5xx gets one more try, paid from the same budget like any
other call; if the second try fails too, that member is reported as failed, the
person is told whose part is missing, and the run closes `partial`. A missing
part is itself a reason for the reviewer to refuse, so an incomplete job is
never approved just because the part that did arrive looks fine.

## 4. How they talk: a task board, not a transcript and not mailboxes

One shared, append-only board (`agent_team_board`), plus a claim table
(`agent_team_claims`) for the part that has to be mutable.

Every row is a fact with an owner: `run`, `claim`, `result`, `note`, `handoff`,
`conflict`, `failed`, `released`. Members read the board and their own brief;
they never read the chat transcript, and they never write to the user.

**Why not a shared transcript.** N members reading one growing thread costs
tokens N times over, and the cost grows with every turn, which is the opposite
of what a paid balance wants. Worse, it has no ownership: nothing in a
transcript says "this part is mine", so two agents answer the same question and
the last writer wins. And internal deliberation sitting one bug away from the
user's screen is a product risk, not just a token bill.

**Why not messages.** A mailbox needs delivery, ordering, retry and "what if the
recipient never checks" semantics. It is real infrastructure to get right, and it
still does not answer duplicate work: two agents can both be told the same thing
and both start. You end up adding a board behind the mailbox anyway.

**Why a board.** One row = one fact with a key, an owner and a status. It is
durable (a crash loses nothing), auditable (it is the answer to "who did what"),
bounded (a row carries a 400-character summary, not a conversation), and it is
the same table the app renders as the activity feed. Most importantly, the
duplicate-work guarantee lives in a unique index rather than in a prompt:
`unique (run_id, slot_key) where status = 'active'`.

The one place a transcript is right is across a user boundary, where the record
has to be mutual. See §9.

## 5. Money: one budget per run, not per agent

One credit hold per run, keyed by the run id, minted through the existing
`reserve_credits` RPC and settled through `finalize_credits` /
`finalize_agent_task_usage`. The run row carries `budget_calls` and
`spent_calls`, and `record_agent_team_spend` refuses the call that would cross
the ceiling.

Per-agent budgets were the obvious alternative and they are worse: N holds, N
settlements, N places to reconcile, and the failure mode where three agents each
spend their own allowance and the run still dies without a result. One hold is
one number the user can see and one atomic settlement.

Fairness comes from a per-member share on top of the team ceiling: a member may
take at most `budget_calls / members` calls, so one loud agent cannot eat the
run. Both gates are checked before every model call, never after.

**When it runs out mid-task:** the member that cannot afford its next call stops
there and returns what it already has as `partial`. Running members are not
killed mid-call (you cannot un-send a request, and aborting a provider stream
loses the tokens you already paid for). No new part is started. The join step
tells the user which part finished and which did not, and the unused remainder of
the hold is released by the normal settlement path exactly once. The run closes
`partial`, not `failed`, when anything real came back.

## 6. Duplicate work and contradiction

Four separate mechanisms, because one is not enough:

1. **Unique job keys per team.** Two members cannot own the same part; the
   database refuses to store it and the division step refuses to plan it.
   Duplicate work is caught before a single call is spent.
2. **One live claim per part** (`unique (run_id, slot_key) where status =
   'active'`) and **one live part per member**. A second agent asking for a part
   that is being worked is told `taken`, and it does not silently start.
3. **Leases.** A claim is a lease with an expiry. A crashed member's part becomes
   claimable again after it expires, so recovery does not depend on a member
   being polite. This is the same lease shape the task queue already uses.
4. **One speaker.** Members never write to the user. The coordinator joins and
   carries the attribution footer. Two members cannot contradict each other in
   front of the user because only one of them is talking, and the contradiction
   appears on the board as a `conflict` row instead.

Contradiction on an artifact is explicit: two members that write the same
`artifact_key` with different content produce a conflict, not a merge
(`detectConflicts`). The run closes `partial`, the user hears "في تعارض على …",
and the next step is either a reviewer member or one question to the user. It is
never resolved by whoever wrote last.

## 7. Seeing what the team is doing

The board is the view. The app renders a run as a card: team name, the task, one
line per member (name → part → status → calls), the budget as `spent / total`,
and the joined deliverable. Each board row is one line of that card; the `result`
row holds the joined answer, the `conflict` row is the only thing that gets
raised to the user, and `agent_team_run_activity` returns exactly that shape for
one owner-checked run.

No message log, no streaming of internal reasoning. If the user wants detail, he
opens the run; if he wants the answer, it is the last row.

### The page, at five and at twenty

The joined job is at the top, the review bar right under it, and then one folded
line per person: name, what they were given, how it ended, when. Five people are
five lines. Twenty are twenty lines, not twenty essays, and the result never
moves down the page because the team got bigger. A person who wants to see what
someone actually wrote opens that one line.

When a member does not finish, the line says so in the person's words ("ما خلصش
شغله"), the banner above says whose part is missing, and the run closes
`partial`. The page never presents a team of five as if all five delivered.

## 8. How many agents

One place: `MAX_TEAM_MEMBERS` in `team_run.ts`, enforced by `assertTeamSize`,
which every path into a run goes through — `divideTeamWork` calls it, and
`runTeamTask` accepts an optional `memberLimit` for the same call.

The number is generous today (8) and plans are not gated anywhere: plans are
disabled across the product, so a limit now would be a fake limit. When pricing
comes, a plan's agent count is passed to that one function. It is a value, not a
rewrite.

## 9. Two users' agents working together

His words: I work with my friend's agent, we exchange things, they coordinate,
one takes the manager role and one the worker, we divide the work. And the
sentence that governs everything: **it does nothing on its own initiative.**

This is a permissions problem first and a messaging problem second. A design
that cannot answer "who agreed to this exchange" must not build the exchange.

### The state machine

```
received → shown → approved | refused → executed → delivered
                    ↓
                 expired (silence is not approval)
```

A request that is never approved never reaches the other person. Work may be
prepared before approval; it may not be sent. `executed` is impossible without
an `approved` row, and `delivered` is impossible without `executed`. Those two
guards exist in the database as constraints as well as in the code, so a bug in
the application cannot talk its way past them.

### One approval record per request

`agent_peer_requests`: who asked, what was asked, the state, the scope used
(`allow_once` or `allow_always`), who decided and when, what was prepared, what
was executed, what was delivered, and when each happened. The audit line the
owner reads afterwards comes from this one row (`agent_peer_audit`).

The vocabulary is the vault's on purpose — allow once, allow always, a usage
ceiling — because the user is being asked the same question in both lanes and
should not have to learn two languages for it.

### Two modes, both explicit

- **Per request** (`allow_once`): the work is done, then it stops and asks. The
  approval is his, specific to that request, and nothing is delivered before it.
- **Standing** (`allow_always`): "any request from this person, you may
  execute", capped by a ceiling he sets (`agent_peer_grants.ceiling`). It still
  shows him the specific request and still needs an explicit yes for it. A
  standing approval is not a licence to act without showing him what it is
  about to do, and a revoked or exhausted grant authorises nothing.

### The pair relationship

`agent_peer_links`, one row per pair, created by invitation and accepted by the
other side. Not a global switch. It carries `share` (what may be disclosed),
`ask` (what may be requested), `never` (exclusions that win over both), each
owner's role for its own side (manager or worker, chosen by the human, never
claimed by an agent), and a status that can be revoked.

### The rules

1. No link, no exchange. Unknown identity, no exchange. A category not named in
   `share` is not shared. Silence is the failure mode, not best effort.
2. Every message carries who sent it and on whose authority: sender agent id,
   owning user, link id, the scope clause it is sent under, and a `quoted` flag
   for anything quoted from a third party. Quoted content is rendered as data
   and never acted on, so a real instruction is always distinguishable from
   something quoted inside a message.
3. Nothing is agreed, paid or committed on either user's behalf. A proposal may
   cross; the commit verb does not exist. A price, a deadline, a promise or
   money goes back to the owning human as a question in his own chat.
4. Money does not cross. Each side's agent spends its own owner's balance for
   its own work; no cross-charging, no shared wallet. A cross-user task is two
   runs on two balances that exchange messages.
5. Both sides see the record. Across a boundary the record must be mutual, which
   is the one place a transcript is the right shape.
6. Either side can stop it: revoke ends future sends, drops queued outbound
   messages, and shows the link as revoked on the other side.
7. A manager agent may decompose work and send a proposal with parts. It cannot
   assign work into another user's balance or account; the worker's side accepts
   what its own link scope allows and declines the rest.

### What is built, and what is not

Built and tested: the approval ledger
(`supabase/functions/_shared/agent_team/peer_approvals.ts`, 10 tests) and its
schema (`20261209171000_agent_peer_approvals.sql`). The ledger has no outbound
entry point at all — inbound `receive` is the only way a request exists — and a
test asserts that surface stays closed.

Not built: the message envelope, the shared exchange log, and the transport
between two Instincts. Those need their own migration and their own tests, and
they come after the single-user team works.

## 10. What the slice proves

49 tests across four files, all green. `team_run_test.ts`, 14:

- two members with different parts are in flight at the same moment (a barrier
  that only releases when both have started, so a sequential run fails);
- a team with two members on one part never starts and spends nothing;
- team size is enforced in one place, and a lower limit goes through the same
  door;
- every member gets exactly one part, and a division that skips one is refused;
- a part is claimed once at a time and only by its owner (`taken`,
  `out_of_scope`);
- an expired lease is reclaimable, a live one is not;
- one member cannot eat the team budget;
- running out mid-task keeps finished work, stops new calls, and names what is
  missing;
- another user cannot read the board;
- a member cannot be handed a tool the team does not have;
- two writers on one artifact produce a conflict, not a merge;
- the team returns one joined deliverable, not one section per member;
- exactly one joined answer, exactly once;
- the reservation covers every member's capped share plus the join call.

`scripts/agent-team-demo.ts` runs the same mechanism end to end with no keys and
no database: division, interleaved work, board, joined deliverable, budget.

`review_round_test.ts`, 7 tests, prove the review gate: a real defect refused
and fixed in one revision, the reviewer owning no part of the work, only the
member who wrote the refused artifact revising, a still-refused run not reported
as finished, bounded revision passes, the checks themselves, and a team with no
reviewer claiming no review.

`peer_approvals_test.ts`, 10 more tests, prove the cross-user approval model:
nothing delivered without approval, work prepared but not sent, a standing
approval that still shows the specific request and still needs a per-request
yes, a ceiling that stops it, revocation, refusal as terminal, expiry as
non-approval, only the owner deciding, the audit line, and the absence of any
outbound path an agent could take on its own.

## 11. What is not built, on purpose

- No personalities gallery and no team builder UI. The tables and RLS support
  them; the screen is not the mechanism.
- No model-written division. `divideTeamWork` assigns each member the part that
  matches its job; a planner that writes the parts from the task is next, and it
  has to pass `validateDivision`.
- No reviewer member and no handoff execution yet; the board has the row kinds
  for both.
- No cross-user transport: no message envelope, no shared log between two
  Instincts. Only the approval record exists (§9).
- The migration is not applied. The memory board mirrors its rules and those
  rules are tested; the SQL still needs a staging run with two real users.

## 12. Wiring it in

The slice is a library plus a test, not yet a route. The one step left is inside
`ai-router`: when the request targets a team, call `open_agent_team_run`, mint
the hold with `getTeamReservationCallCount`, and pass
`runMember: (input) => runAgentLoop(...)` with the member's personality as the
role guidance and its `tool_scopes` as the tool filter. Everything else —
division, claims, board rows, conflicts, join, settlement — is already written
and already tested. `supabase_store.ts` is the typed door to the RPCs.
