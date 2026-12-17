# The work a plain turn hands off

Plain chat answers in one call and carries no tools (`plain_chat.ts`). Before this, a plain turn could
not do work at all: the only way to get work done was to leave the path he talks on. He asked for the
opposite on 15 Dec: talk to me while the work runs, and send me the result when it is done.

## The shape

1. **The reply** is written in the request, as it is today, and he reads it in a few seconds.
2. **The work** is one row in `agent_task_jobs` with `job_type = 'chat_work'`. The worker claims it,
   runs it through the router's own agent path, and writes the answer into the same conversation as an
   ordinary assistant message. The push follows on the channel he is on.

## Why a block and not a tool call

The first version of this was a native tool on the chat call. It was rejected on evidence, not taste:
`index.ts:648` records that 62 of 78 empty planner attempts on 15 Dec ended with `finish_reason:
tool_calls` and no content on this gateway, so a tool offered on the chat path is a coin flip that
lands on "no answer" - the exact failure he complained about. The block uses the convention the repo
already has for a model-to-server payload (` ```agent` in `plumbing.ts`), never reaches him, and keeps
the property that matters: the model decides. Do not "modernise" this back into a tool call without
re-measuring that number first.

## The one door

The decision is the model's, never a word matcher - the matcher is what v397 deleted. The plain-chat
prompt carries `workBlockInstruction()`: if, and only if, the message needs real work (a tool, a
search, a file, a connector), end the reply with one fenced `work` block:

    ```work
    {"objective": "what to do", "expected_seconds": 60}
    ```

A greeting, a question she can answer, a thank-you and a follow-up get no block. The block is a
control payload, the same house pattern as the ```agent card: `createWorkBlockFilter` holds it back as
the answer streams, so no part of it is ever painted, and `readWorkBlock` removes it from the stored
reply. A block that cannot be parsed opens no job and still never reaches him.

## What runs it

- `_shared/chat_work.ts` - the door: the instruction, the filter, the order, the job, the in-flight
  record, the delivery.
- `_shared/chat_work_job.ts` - the job: call the router's agent path, write the answer once, push it
  once, and speak when the work did not finish.
- `agent-task-worker` and `agent-task-scheduler` both dispatch `chat_work`, so a wake that never
  landed costs latency and never the work.

## The rules it keeps

| Rule | How |
| --- | --- |
| He reads the reply, never the block | the filter, on the stream and on the stored text |
| A failed queue costs him nothing | the handoff runs after the reply is stored, and leaves no row when it fails |
| One job per message | `idempotency_key = chat-work:<user message id>` |
| One answer per job | `request_id` is a uuid derived from the job id, and `suly_messages.request_id` is unique |
| One push per job | `payload.delivered_at`, claimed before the send and released when the send fails |
| Work that did not finish still speaks | `workFailureText()`, the router's existing `agent_incomplete` sentence |
| A job the queue killed is not silence | `speakUnspokenFailures`, on every tick |
| She knows what is running | `inFlightBlock` in the plain-chat prompt, read from the queue every turn |
| Another conversation's work does not leak | only its existence is named, never its objective |

## The lane

`20261215150000_chat_work_lane.sql` gives a job a `lane` derived from its type (`chat_work` is `chat`,
everything else is `background`) and keeps one running job per account **per lane**. Without it a
two-minute task run holds chat work behind it, which reads to him as her having stopped answering.

## Switches

| Variable | Default | What it does |
| --- | --- | --- |
| `S0LY_CHAT_WORK_USERS` | empty - nobody | Comma-separated user ids that get the handoff, or `*` for every account. Absent or empty means no account has it: the feature reaches a person only after it was measured on a test account. Adding an id is the same edit as removing one, so a rollback is an env change, not a deploy. Same shape as `STAGED_LOOP_USERS`. |
| `S0LY_CHAT_WORK` | unset | `off` is the hard kill and wins over the list: a named account stops with one word and the list is left as it is. |
| `S0LY_PLAIN_CHAT` | on | `off` restores the pre-v397 routing (see `plain_chat.ts`). |

The order this is meant to be turned on in: the benchmark's test accounts are added first and the four
sentences are measured there; the person's own id is added afterwards, as its own step.

## Not here

- The app has no realtime subscription, so a delivered row appears on next load. Telegram is the door
  that gets a real push.
- Nothing in this path writes her words. The failure sentence is the one the router already uses, and
  the reply and the answer are the model's.
