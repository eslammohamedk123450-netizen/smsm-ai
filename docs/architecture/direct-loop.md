# The direct loop: one turn, several steps, one reply

Status: design for approval, nothing built. Author: capabilities lane, 15 Dec 21:5x.
The failing test that proves the gap: `supabase/functions/telegram-webhook/direct_loop_gap_test.ts`.

## The gap, stated as behaviour

Today one turn is one model call. A turn that needs a tool has two exits and neither is a loop:

- the classifier says TOOL and the turn leaves for the router (one call there, no coming back);
- the classifier says CHAT and the model ends its reply with a `work` block, which opens a
  background job whose answer arrives later, as a second message.

So she can answer, or she can hand off, but she cannot decide, act, look at what came back, and
decide again. Anything that needs two dependent steps — read the file, then search for what the
file says it is missing — cannot happen inside a turn at all.

## The loop

`_shared/direct_loop.ts`, called from `askMinimalChat` in place of the single attempt when the turn
needs work. One door: the site, Telegram and `direct_turn.ts` all reach it through the same file.

```
model → ```tool {"tool":"document.read","args":{}} → server runs it
      → result appended as a data message → model again
      → … until the model writes a reply with no block → that text is the answer
```

A `tool` block, not a native tool call, and that is measured rather than preferred: on 15 Dec, 62 of
78 empty planner attempts on this gateway ended with `finish_reason: tool_calls` and no content
(`ai-router/index.ts:648`). A native call on this path is a coin flip that lands on no answer.

**One reply per turn.** Only the final text is persisted and sent. Intermediate model text is never
stored as her message and never pushed; it becomes a step row. The reply is written through the same
request id the turn already has, and claimed the way tonight's delivery claim works
(`insertAssistantOnce` + `claimDelivery`), so a retried turn cannot post twice.

**Budgets, both explicit.** `MAX_STEPS = 6` and `WALL_CLOCK_MS = 90_000`, plus a per-tool timeout
(document read 10 s, web search 20 s). A step that would cross either budget is not run: the loop
stops with what it has and the step row says `budget_exhausted`. Nothing here is a latency target;
it is the number past which a turn is not a conversation any more.

**A failing tool is data.** Every tool returns `{ ok, data }` or `{ ok: false, code, sentence }`. The
result goes back to her as data with the code and one plain sentence, and she decides what to do —
say it did not work, try another tool, or answer from what she has. Nothing thrown inside a tool
ends the turn.

**An unknown tool is said, not faked.** A tool name that is not in the surface comes back as
`unknown_tool` with one sentence. A second ask for the same unknown name ends the loop; the reply is
that sentence. She never reports a step she did not take.

**Every step is written down.** One row per step in `suly_direct_steps`: `request_id`, `step_index`,
`tool`, `args` (her own arguments — the query, the fact, the document id), `status`, `output_chars`,
`output_excerpt` (200 chars), `error_code`, `duration_ms`, `tokens`. The document's own text is never
copied into the row: it is already in `reference_documents`, and a second copy is a second place to
leak from. This is the record he asked for; a loop without it cannot be debugged or billed.

**The persona does not move.** The loop adds one instruction block to the same single system message
the work door already appends, and `MINIMAL_CHAT_PERSONA` is untouched, character for character. The
shape of a reply is unchanged: one text, her voice, no headings, no asterisks.

**Off by one switch.** `S0LY_DIRECT_LOOP` (default off until proven). Off is today's behaviour,
exactly: the classifier, the work door, the router.

## The three tools, and why these three

| tool | what it does | existing code it calls |
| --- | --- | --- |
| `document.read` | the newest document in this conversation, its text | `newestDocumentForConversation`, `readDocumentParts` |
| `web.search` | one query, dated results | `readTavilyApiKey`, `runWebSearch` |
| `memory.save` | one fact, saved to the account's memory | `rememberAccountMemory` / `rememberSavedNote` |

Three, because they are the three the migration already moved, they are the three a real multi-step
task needs, and every one of them is a read or a write to his own account — no send, no spend, no
approval, so the loop cannot commit him to anything while it is being proved.

## Where it meets the work door (the decision I want your word on)

The flip we held was "a TOOL turn is answered here and its work is opened". With a loop the rule is
better and it makes the flip unnecessary:

> A turn that needs work runs here, in the turn, until it is done or the budget is spent. What does
> not fit the budget hands off with a resume point — the same parts-and-resume machinery the
> document summary already uses.

That means the classifier's TOOL verdict stops meaning "leave" and starts meaning "this turn has
work in it". It is also the only version where "she does the thing" is true rather than "she says she
will".

## What the loop may do, and what it may never do

The line is not "does it write a row". A task in his own list is one tap to remove, and it is the
thing he keeps asking her to do; refusing that turns her back into a chatbot.

> The loop may write inside his account, and may never act outside it.

So: `document.read` and `web.search` read; `task.create`, `memory.save` and `work.open` write rows
that belong to him and to nobody else. Nothing on the surface sends to another person, spends,
deletes, or changes an account. A tool that would do any of those needs the approval path first, and
`assertNoCommittingTool` in `direct_loop.ts` makes adding one without it a failing test.

The surface itself is pinned by `direct_loop_surface_test.ts`: the five names in order, each with its
kind and a line saying which side of the boundary it is on. A sixth tool fails that test until
somebody writes down why it is allowed, which is how this stays a decision instead of a drift.

---

## What proves it

`direct_loop_gap_test.ts`, run against the current tree, red today. One real task that needs three
dependent steps — read the document, search for what it names, save the finding — with a scripted
model, asserting:

1. three model calls, and each one carries the previous step's result in its own message;
2. exactly one assistant row written, and it is the final text with no block in it;
3. exactly three step rows, in order, with the tool names;
4. a tool that returns an error is data, and the turn still answers once;
5. an unknown tool is a sentence, never a claimed success.

Then the same task on a fresh account, with the rows as evidence — not a description of them.
