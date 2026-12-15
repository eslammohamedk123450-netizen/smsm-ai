# Account memory

One memory per account. The app, the Telegram bot and the site read and write the
same rows, so an account opened anywhere is talking to the same agent that knows
the same things.

Branch: `feat/account-memory` (built 2026-12-13). Migration:
`20261213020000_account_memory.sql`.

## What it replaced

Before this branch there were three places to remember something and none of them
answered the question "does the agent know what I told it on the other surface?".

| Store | What was wrong |
| --- | --- |
| `agent_memories` + `agent/memory.ts` | The insert never set the `NOT NULL` `memory_key`, so every write failed; the reader only accepted provider types (`openai`, `openrouter`, `custom`) that no live provider uses, so it never returned anything either. |
| `user_task_memories` + `_shared/task_memory.ts` | Request/answer pairs per feature. Reading needed an embedding, and no live provider serves one, so the table was write-only - 13 rows of greetings and small talk on the owner's account, unreadable. |
| `suly_user_facts` + `_shared/user_facts.ts` | Facts typed on an account page that no screen ever offered. No writer existed; the table was empty. |

All three are folded into `agent_memories` by the migration. The old tables stay
in place, unwritten, so nothing that still names them breaks. `agent/memory.ts`,
`_shared/task_memory.ts` and `_shared/user_facts.ts` are deleted.

## The store

`public.agent_memories`, one row per thing the agent remembers about an account:

- `user_id` - the account. Every read and write is scoped to it.
- `memory_key` - unique per account (`UNIQUE (user_id, memory_key)`); the write
  path derives it from the content, so saying the same thing twice is one memory.
- `content` - the memory itself, in the person's own words.
- `kind` - `fact`, `preference`, `event`, `task`, `note`.
- `surface` - `telegram`, `app`, `site`, `worker`: where it was learned.
- `importance` - 1..5; decides what survives a full prompt block.
- `status` - `active` or `archived` (a deleted memory is archived, not destroyed).
- `source_ref` - the conversation it came from.

## Write path

`supabase/functions/_shared/account_memory.ts` → `rememberTurn()` → the
`public.suly_account_memory_write(...)` function (service role only).

The router calls `rememberTurn` once per finished turn, in every mode:

- plain chat (`basicChatOnly`), which is what the app and the bot actually run;
- the racing/streaming engine (`persistLearning`);
- the staged loop (`learnFromStagedTurn`);
- the agent loop.

What a turn is worth is decided without a model call (`distillTurnMemory`):

- an explicit "افتكر / خلي بالك / remember" keeps the words with the command
  stripped, `kind = fact`, importance 5;
- a first-person statement about the person ("أنا ساكن في طنطا", "بحب القهوة
  السادة") becomes a `fact` or a `preference`, importance 4;
- a turn that ran a tool or produced a file leaves one `task` line;
- small talk and questions leave nothing;
- a pasted credential is never stored (`containsSensitiveText`).

The agent's own memory tool (`task_memory_save`) writes through the same function.

## Read path

`readAccountMemory()` → `public.suly_account_memory_read(user, query, limit)`
(service role only). The router reads it on every turn, in every mode, and puts
`buildAccountMemoryBlock()` in the prompt.

Reading never needs an embedding provider: relevance is

1. the whole question appears in the memory (rank 2),
2. any word of three letters or more appears in it (rank 1),
3. otherwise importance and recency, and a 45-day recency window keeps the agent
   from answering as a stranger.

That is deliberate. The previous design answered "the agent remembers nothing"
whenever an embedding gateway was down or missing, which was always.

The agent's `memory_search` tool reads the same function.

## The surface

`surfaceFromRequest()` reads `x-solina-surface`; the Telegram webhook sends
`telegram`, everything else defaults to `app`. The header only labels where a
memory came from - it never changes what the account knows.

## Seeing and correcting it

- **Site:** `marketing/solina/memory/index.html` (`/memory`), built the same way
  as `/logins`, `/people` and `/invites`: the list with its kind, where it came
  from and its date; tap a row to edit or delete; `+` to add one yourself. It
  calls `suly_memory_list_self`, `suly_memory_add_self`,
  `suly_memory_update_self`, `suly_memory_delete_self` - all `security definer`
  functions that answer for `auth.uid()` and take no user id.
- **Where it is reachable from:** not the bottom bar. The bar is four
  destinations plus «المزيد» and then the account gear, so `/memory` is a row
  inside the sheet the dots already open (`a.menuitem`, with a title and one line
  saying what the page is), and `markPage` marks that row current the same way it
  marks a bar item.
- **Telegram:** `/memory` lists what the account remembers, from
  `suly_account_memory_read`, and says where to correct it.
- The page ships by existing: `deploy-pages.yml` publishes the
  `marketing/solina` tree, so no list to edit. Like every page it goes live only
  from the owner's release marker.

## Proof

`account_memory_test.ts` (11 tests) covers the heuristics, the dedupe, the
per-account isolation and the cross-surface read through the same functions the
router uses.

The live proof was run against the real project with the QA account
(`qa-test@smsm-ai.example`):

1. the Telegram surface wrote "أخويا اسمه كريم وبيدرس طب" (`rememberTurn`,
   `surface = telegram`);
2. the router's read path returned it for a different question;
3. `suly_memory_list_self` as that signed-in account returned the same row - the
   site page's own call;
4. an edit through `suly_memory_update_self` was what the router read next;
5. another account's list and read returned nothing;
6. a delete through `suly_memory_delete_self` made the router stop knowing it.

## Still open

- Nothing is deployed: the router change needs an `ai-router` deploy and the
  Telegram surface label a `telegram-webhook` deploy; `/memory` needs a release
  marker. Until then the live bot writes no memory.
- The semantic cache and the embedding-based layers stay off. No live provider
  serves an embeddings endpoint, and memory no longer depends on one. When one
  exists, `p_embedding` is already a parameter of the write function.
- `user_task_memories` still holds its 13 old rows. They are not read; a cleanup
  migration can archive them once the new path has run in production for a while.

## A row written to be consumed is not a row to compare against

Measured on 15 Dec, twice in one hour, and both times it looked like a memory defect and was not one.

The turn writes a provisional row before the reply so that a save claim is true when it is made. That
row holds the turn's own words, which means every fact inside the sentence looks already stored to the
comparison that runs after the reply. Two consequences, both seen live:

- «أختي اسمها منة، وهي ساكنة في إسكندرية» stored the city and lost the name, because the name was
  inside the stamp.
- A single-fact turn stored nothing at all, because the one fact it found was "already" in the stamp,
  and then the stamp was dropped as unsettled. The replies still sounded right, which is why nothing
  looked wrong for an hour.

The rule this leaves: a row that exists to be consumed must be consumed before anything is compared
against it, and until it is consumed it must not be visible to the comparison. Here the stamp settles
with the turn's first fact before the loop reads the account, so by the time anything is compared the
row is a fact rather than a sentence.

The general shape is worth remembering: two writers over one turn, and a placeholder that both of them
can see, produce either a duplicate or a silent loss depending on which one looks first.

## When an order has to satisfy two rules at once, one of the two things is not what it looks like

The stamp has to be consumed before anything is compared, or the turn's own sentence swallows the
facts inside it. The comparison has to run before the stamp is settled, or a fact the account already
has becomes a second row. Both were measured live within an hour of each other, on 15 Dec, and each
fix broke the other.

No ordering satisfies both, because the stamp was doing two jobs: it was a placeholder that had to be
written early, and it was a row the comparison could see. The thing that breaks the circle is deciding
what the row is for, not finding a better order: the comparison now ignores any row whose content is
exactly the message the turn sent, so the stamp stops being evidence of anything and the order stops
mattering. The same reasoning is why a produced document is a pointer in `source_ref` rather than a copy
of the text - a row that is two things at once will always need an ordering that cannot exist.

## The vocabulary decides the key, the model's word never does

Measured on 15 Dec: the same city came out as `fact:city-...` on one build and
`fact:other-الحساب-صاحب-مكان` on the next, because the judgement named the attribute «مكان» that time.
The comparison still caught the repeat, but a key that moves with the model's wording is not a key. City
now knows مكان and منطق, and the rule stands for every category: a word the vocabulary does not know
belongs in the vocabulary, not in the key.

## The block was expensive because of what we wrote for ourselves, not because of what he told us

Measured on 16 Dec with a twelve-row account and the same builder, four kinds of turn:

| turn | before | after |
| --- | --- | --- |
| plain greeting | 841 chars / 281 est. tokens | 521 / 174 |
| past question | 870 / 290 | 567 / 189 |
| named person | 891 / 297 | 567 / 189 |
| work turn | 949 / 317 | 600 / 200 |

A greeting's 841 characters broke down as roughly 530 of rule lines and header, 150 of conversation
thread, and about 60 of his facts. The rows he asked about were never what made the prompt expensive;
the instructions we wrote for ourselves were. That is the opposite of the assumption everyone starts
with, and it is why the three changes that mattered were the rules, the thread and the caps, in that
order, rather than better retrieval of facts.

The test for compressing a rule line, since this is where the cost is: every clause has a live failure
behind it, or it goes. A clause that cannot name the failure it prevents is padding.

The strict relevance gate - a row on a task turn must match the message - was written, measured and
taken back out the same night. It emptied the block on «اسم أختي إيه وفين ساكنة؟»: "names a person" was
read off the row's own words rather than the question's, so a question about a sister scored zero
against her rows. When that detection is rebuilt, it is built from the question, not from the row.
