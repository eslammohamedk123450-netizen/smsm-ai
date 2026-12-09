# Memory tiers and task state

Two things the owner asked for on 9 Dec 2026, in the loop rather than bolted on: memory that tells
apart what is worth keeping, and an agent that knows where it stands. This is the design, what
already existed, and the gap that is now built.

## What existed before this

Three similarity piles, no types, no rules:

- `agent_memories` - every successful turn inserts the user's own message with an embedding; read
  back by cosine similarity at 0.7 or better. Small talk lands there exactly like a preference.
- `suly_task_memory` - a summary row with an `importance` number the *caller* chooses, a content
  hash for dedupe, and a source ref.
- quick replies and `user_learned_skills` - the cache and the explicit "learn this" path.

Task state existed only for background jobs (`agent_task_jobs`, `task_ledger`, the
`agent_task_execution_state` lease RPC): what a worker is doing, not what the person is waiting for.
Nothing in the loop lane could answer "is that finished?" after the turn ended, so the answer had to
come from the transcript, which is how an agent ends up saying "آه صحيح، أنا نسيت".

## The tiers

| Tier | What writes it | What reads it | Why it is its own tier |
| --- | --- | --- | --- |
| `chatter` | nothing: it is the refusal | nobody | greetings, "تمام", "شكراً". A polite turn teaches nothing worth a row |
| `episode` | a turn that acted, one line, carrying the ledger's own action | "اللي عملته امبارح", follow-ups | what happened is worth keeping but is not a fact about him |
| `fact` | only what he stated or a tool confirmed, with the turn as its source | planning, answering, the thinking stage's gaps | never inferred; an inferred fact is how an agent invents a birthday |
| `preference` | what he stated as a rule, or a correction he made | style, channel, format, what needs his yes | a correction is evidence about a rule, so he should not have to say it twice |
| `candidate` | the agent's own inference | only to ask about it | never read as a fact, promoted when it comes back a second time |

`agent/memory_tiers.ts` holds the rules; a `MemoryPort` is injected, so the module touches no table
and nothing leaves the user's own store. `classifyTurn` returns what a turn may write and why;
`promoteOnRepeat` turns a candidate into a fact on the second sighting; `readForTurn` returns facts
before preferences before episodes and keeps candidates in a separate, labelled list;
`memoryBlock` is what a prompt may carry, each line with its source. Credential shapes are refused
in every tier, including inside an inference.

## Task state

`agent/task_state.ts` derives state from the turn (its organised tasks, its plan, its ledger) and
from the items carried in through a port. Four states: `done`, `open`, `waiting_on_user`, `failed`.

Two rules make it worth trusting:

1. **`done` needs evidence.** A task is done only when a ledger entry for one of its steps was
   `observed`. A task the model talked about but nothing ran for stays open.
2. **An untouched item keeps its state.** "Open" survives turns, so an unfinished thing cannot
   quietly disappear because the conversation moved on.

A turn that stopped for an approval, or for a question, marks the item `waiting_on_user` with what
it is waiting for, so the next turn starts from that instead of from the model's memory of it.

`completionClaims` is the honesty guard in both directions the owner asked for: an answer that says
everything is finished while something is open is caught, and the correction is built from state
only (`stateCorrection`), naming the open items. A per-item claim needs that item's own words next
to a completion word, so "تم ملخص الاجتماع. إرسال الإيميل لسه" is not a false positive.

## Reminders ride on the same state

A reminder is an open item with a `dueAt`. `reminderFor` returns the item's id and outcome, so a
reminder that fires knows what it is about; `dueReminders` returns what is due, soonest first, and
never a finished item. The existing `agent-task-scheduler` supplies the clock and the wake; this
module supplies what the wake is about. What is still missing is the table the items live in.

## What is built and what is not

Built: both modules, wired into the composer. The head builds the state from its own turn, carries
`priorState` in, corrects an over-claiming answer, and returns the state on the turn so the caller
can persist it.

Not built, deliberately, because it is a storage decision and not mine to make: the table (or the
existing table extended) that `TaskStatePort` and `MemoryPort` write to, the migration that adds a
`tier` column to memory, and the read path that replaces the raw-message insert in `index.ts` with
`classifyTurn` + `writeTurn`. Until those land the rules exist and are proven, but the live path
still writes the old way.

## Tests

`memory_tiers_test.ts` (11 cases) proves each tier, the promotion rule, the read precedence, the
credential refusal and the unconfirmed marking. `task_state_test.ts` (14 cases) proves the done/open
distinction, evidence, carrying an item across turns, waiting states, the completion guard, and the
reminder derivation. `head_test.ts` adds the two composer cases: an over-claiming answer is
corrected, and a finished turn carries the action that proves it.

Mutation check: six behaviours were removed one at a time; five were caught by name (planned counts
as done, carried items dropped, blanket claim unchecked, inference written as confirmed, the head
not checking the answer). The sixth, the small-talk guard, first survived because the test only
asserted "not kept" and not *why*; the test now asserts the reason, and removing the guard turns it
red.
