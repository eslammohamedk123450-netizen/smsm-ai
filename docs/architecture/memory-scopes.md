# Memory: five scopes, one turn

`account-memory.md` gave the account one memory. This is the layer above it: five
memories, the rule for what each turn carries, and the record of the work itself.

Branch: `feat/memory-scopes` (built 2026-12-13). Migrations:
`20261213220000_memory_scopes.sql` (structure) and `20261213221000_memory_seed.sql`
(the fifteen fixes and eight rules it starts with).

## Why one memory was not enough

One table answered "does she know me". It could not answer the two questions the
owner asks most, because a fix, a company fact and her own character all competed
for the same twelve prompt slots:

- **"فين وصلنا؟"** - where the project got to, and what is still open. Nothing stored
  that. A fix landed as a commit and a deploy row, and both are written for machines.
- **"ده كان اتصلح قبل كده"** - whether this break happened before. Nothing counted
  returns either, so the same break could be diagnosed from scratch a third time.

## The five scopes

| Scope | What it holds | Where it lives | Who may read it |
| --- | --- | --- | --- |
| الشخص | who he is, his projects, preferences, decisions | `agent_memories`, `scope = 'person'` | that account only |
| الكلام | what was said, recent and older | `agent_memories`, `scope = 'conversation'` | that account only |
| الشغل | every fix: symptom, cause, fix, rule, state; and where each area got to | `suly_work_log`, `suly_work_state`, `suly_project_rules` | project admins (`suly_project_admins`) |
| الشركة | what Suly is, its products, who owns it, how to reach it | `suly_company_memory` | every account, only when asked |
| عن نفسها | her name, character, boundaries, what she can do today | `suly_self_memory` | every account, every turn |

The company and self scopes are not per-account rows. Copying "Suly was founded in
2025" into every account would make one fact that has to be corrected in a thousand
places; they are one table each, and `suly_memory_context` returns them for whoever
asks.

## Write path

- **Per-account:** `suly_memory_write(...)` is the one writer, now with a `scope`
  parameter. `suly_account_memory_write` keeps its exact old signature and delegates
  with `scope = 'person'`, so a router bundle that predates this migration keeps
  working. The router writes once per finished turn: a fact or preference about the
  person goes to `person`, a turn that did work leaves a `task` line in
  `conversation`.
- **Work:** `suly_work_record(...)` upserts on `project + fingerprint(title)`. The
  same break coming back is the same row with `hits + 1` and `last_seen_at` moved -
  that counter is what lets the prompt say "this happened before".
- **Work, written by the work itself:** `scripts/deploy-function.sh` calls
  `scripts/work-log-record.py` after every deploy. The row comes from the commit:
  `fix(telegram): ...` names the area, the first paragraph of the body is the cause,
  a `Rule:` trailer is the rule it produced, and the sha and the platform version are
  the evidence. A fix cannot land without leaving its cause and rule behind, and
  nobody has to remember to write it down.
- **Where we got to:** `suly_work_state_set(area, state, open_items)` - one sentence
  per area plus what is still open.

## Read path

`readMemoryContext()` in `_shared/memory_scopes.ts` calls `suly_memory_context` once
per turn and gets the five slices back, already ranked and bounded. `buildMemoryBlock`
then decides what enters the prompt:

1. **عن نفسها is always there**, with the services this account can actually use right
   now (`connectionCapabilities`, from the connection state the turn already read).
2. **الشركة is never volunteered.** A Suly fact enters the prompt only when the message
   is about Suly - `companyIntent` - because "الشركة" in a greeting is the leak that
   makes an assistant feel like a brochure.
3. **الشغل enters on the work intent** ("فين وصلنا", "مش شغال", "رجع تاني") **or when
   the message names something the log has seen**. It carries the state lines, then up
   to three entries with cause, fix, rule and the commit that made them true, and a
   line that says "ده حصل قبل كده" when `hits > 1`.
4. **الشخص enters as background**, ranked by the same lexical rule the store uses, and
   **when the question is "تعرفيني؟" it is capped at two lines with a directive not to
   recite the record** - the answer to "do you know me" is a name and one ordinary
   thing, not a read-back.
5. **الكلام carries the last three turns of thread**, so a follow-up does not start
   from zero.

The whole block is capped (1800 characters by default) and the router measures prompt
overhead, so a scope that grows cannot quietly eat the turn's budget.

## What reads it

- `ai-router` on every turn, in every mode, through `readMemoryContext` +
  `buildMemoryBlock` (`contextBlocks`).
- The site's memory page through `suly_memory_list_self_scoped` and, for the owner,
  `suly_work_list_self`.
- `suly_account_memory_read` still exists unchanged for anything that has not moved to
  the scoped read.

## Proof

`_shared/memory_scopes_test.ts` (14 tests) covers the routing rules: self always in,
company only when asked, work on intent and on a named break, the repeat line, the
two-line cap on "تعرفيني", the character budget, a failed store returning an empty
memory instead of a thrown turn, and the commit-to-work-row parser.
`account_memory_test.ts` gained the test that a fact and a task land in different
scopes.

The live proof is run against the real project: the memory rows, the work log and the
prompt block the router would send, with the model answering from it. It is recorded
in the branch's report; the production turn needs an `ai-router` deploy.

## Still open

- `ai-router` needs a deploy from the deploy lane: this is a feature branch, and the
  deploy-lanes rule says the lane that owns `ai-router` ships it. Deploy request:
  `scripts/deploy-function.sh <sha> ai-router verify feature-memory-scopes`.
- The site has no page for the work log yet; `suly_work_list_self` is the read it
  needs, and `/memory` already exists for the person's own scopes.
- Work rows are written by deploys today. A turn that *breaks* something has no row
  until it is fixed; the next step is a row from the failure path, which needs the
  router's failure reason, not just its message.

## The seam with the account store

Two lanes own one read, so the line is drawn in the database rather than in a promise:

- **The project log owns** `suly_work_log`, `suly_work_state`, `suly_project_rules`,
  `suly_work_record`, `suly_work_state_set`, `suly_work_list_self` and
  `public.suly_work_slice(user, query, limit)`.
- **The account store owns** `agent_memories`, its scopes, `suly_memory_write`,
  `suly_account_memory_write` and `suly_memory_context`.

`suly_work_slice` returns `{state, entries}` - the same two things `suly_memory_context`
used to build inline - and the project-admin gate is inside it, so a caller cannot
forget it. For the owner and for a customer account, across three queries, its output is
byte-identical to the inline version it replaces: swapping the call in is not a behaviour
change.

`agent_memories.scope` and the fact that `suly_account_memory_write` delegates rather
than writing directly are load-bearing for the account scopes; if they change, the
person and conversation slices stop being separable.
