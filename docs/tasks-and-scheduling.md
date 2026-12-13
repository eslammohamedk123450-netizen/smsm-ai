# Tasks and scheduling

A task is work the person writes down once and the agent keeps coming back to. It has an owner, a
state, and a schedule; the agent picks it up, works, reports, and picks it up again. Nothing about
it lives in a timer inside a function: a due task becomes one row in the queue this platform
already runs.

## The three fields

| Field | What it means | Where it lives |
| --- | --- | --- |
| Owner | one account, `user_id` | `public.user_tasks.user_id` |
| State | `active`, `paused`, `done`, `cancelled` | `public.user_tasks.state` |
| Schedule | `manual`, `once`, `daily`, `weekly`, `every_hours` + its fields, in the task's own timezone | `public.user_tasks` + `suly_task_next_run` |

`next_run_at` is the only clock. It is computed by `public.suly_task_next_run` when a task is
created, edited, resumed, or finished, and it is advanced in the same statement that enqueues the
run, so a task cannot fire twice for one occurrence.

## The one scheduler

`agent-task-scheduler` (the tick that already exists, v13) now does one thing more at the top of
each tick:

1. `suly_task_enqueue_due(5)` locks the tasks whose `next_run_at` has passed (`for update skip
   locked`), advances each one's `next_run_at`, opens a `user_task_runs` row, and inserts an
   `agent_task_jobs` row with `job_type = 'user_task'` and payload
   `{user_id, task_id, run_id, objective}`.
2. The existing claim, lease, heartbeat, retry budget and settlement are then used unchanged.
3. `processUserTask` asks `suly_task_begin_run` for the run, keeps one conversation per task
   (`suly_conversations`, attached once, so run 4 sees what runs 1–3 did), asks `ai-router` the
   same way a chat message does (a real minted user session, the same model chain), records the
   report with `suly_task_finish_run`, and sends it to the person's Telegram chat.
4. A failed run still sends one line ("المرة دي ما كملتش…") instead of staying silent, and the
   queue's own retry decides whether it runs again.

There is no second timer, no cron table, and no separate worker.

## What a run is told

`_shared/user_task_prompt.ts` writes the run's message: the task, its brief, its cadence, the
current time in the task's timezone, which attempt this is, and the previous run's report with
"كمّل من هنا". It also states the rules a run needs because nobody is there to answer: work now,
do not wait for a reply, never do anything that needs his explicit approval, and do not invent work
when the task is already finished.

## The surfaces

- **Site**: `/tasks/` (`marketing/solina/tasks/index.html`) — the list, the detail with the run
  history, and the schedule editor. It reads and writes through `suly_tasks_self`,
  `suly_task_create`, `suly_task_edit`, `suly_task_state`, `suly_task_run_now`, `suly_task_delete`,
  `suly_task_detail`. Same rows the bot writes.
- **Bot**: the `tasks` skill family (`ai-router/skills/families/tasks.ts`): `task.create`,
  `task.list`, `task.set_state`, `task.run_now`. A task made in conversation shows up on the site,
  and a task made on the site can be paused by asking the bot.

## Safety

- Both tables have RLS on with no policies and the client roles revoked; the `suly_task_*_for`
  functions are `security definer` and take the owner explicitly, so the page wrapper and the
  agent's tools share one body and neither can name another account.
- `task.run_now` is the only skill that starts work; it checks the queue's own "one running job per
  account" rule and answers `busy` instead of queueing behind it.
- Deleting is not a bot skill. The site deletes behind an explicit confirm.

## Tests

- `_shared/user_task_prompt.test.ts` — the run's words: no-answer rule, previous report, the
  no-invention rule, the payload's owner check.
- `_shared/telegram_delivery.test.ts` — the report reaches the linked chat, and an unlinked account
  or a missing token is recorded rather than thrown.
- `skills/tests/tasks.test.ts` — 13 tests: an incomplete schedule is refused instead of saved, a
  name that matches two tasks is never guessed between, a busy account is told to wait, and the
  schedule is read back in the same words the site shows.
- `marketing/solina/tasks/index.html` was driven in a browser (jsdom harness + Chromium
  screenshots): list, detail, form, cadence switching, save, run-now, pause, delete-with-confirm.

## Not in this round

- The Android app has no tasks screen; the site and the bot are the two surfaces.
- A run that needs his approval says so in its report; the approval itself still happens in
  conversation, not on the tasks page.
