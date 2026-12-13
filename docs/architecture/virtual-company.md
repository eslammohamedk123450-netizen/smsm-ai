# The virtual company (الشركة)

Status: first version on `feat/virtual-company`, branched from `release/v1` at
`5d5b6b18`. Nothing deployed, no migration applied, nothing published.

He asked for a company, not a chatbot: he types a name and a field, and gets
departments, each an agent with its own persona, a manager over them, reviewers,
and tasks that get distributed and come back as work. The standard he set is
that the org is not a diagram: a department that cannot be given a task and
cannot come back with work is decoration.

## What is real, and what is not

Real, and covered by tests in `supabase/functions/_shared/company/`:

- **The roster.** `buildCompany({name, field})` produces the nine departments he
  named, in his order, each with a persona that names the company and the field
  and says something true about the market the field implies. The field is read,
  not stored: it picks a sector (food, retail, tech, services, education,
  health, real estate, media, logistics, other) and the sector decides what the
  personas say about the market and what goes wrong in it. Deterministic: the
  same name and field always produce the same company, so a persona can be read
  and argued with instead of guessed at.
- **Routing.** `routeCompanyTask(company, objective)` decides which department
  owns a task, with a reason in his words. It is deterministic on purpose: a
  model that picks the department picks a different one on a rerun and cannot be
  argued with. A task that fits no department is not guessed at: it goes to the
  manager (`triage`), and nothing is spent.
- **The team.** `companyTeamFor` turns the routed departments into the smallest
  team that can finish the task, running on the existing team runtime
  (`_shared/agent_team`): one owner per part, one board, one budget for the run.
  The manager and the reviewer are officers of the company and never members of
  the division, so the one who checks the work is never the one who wrote it.
- **The review.** `reviewCompanyWork` holds or approves the joined deliverable.
  The checks are the defects that actually show up: a price asked for and never
  written, a placeholder left in, formal Arabic when he asked for Egyptian, two
  prices in one page, a department that never answered, a technical name leaking
  into the text.
- **The task.** `runCompanyTask` routes, runs, joins and reviews, and returns the
  stages he watches (`routed`, `working`, `review`, `closed`) with a status of
  `done`, `held`, `triage` or `failed`. Held work is not reported as finished.
- **The page.** `/company/` in the site's own language: create the company, see
  the departments and their personas, send a task, watch it land and come back,
  and the manager's board with what each department is carrying.

Not real yet, and not hidden behind the page:

- **A department's work is one agent turn, not a long-running agent.** In
  production the department's brief is queued as a `brain_task` and runs through
  `ai-router` with the user's own token, so credits, tools and approvals are the
  existing ones. The task survives the page, but a department still answers in
  one turn: it does not come back for a second pass on its own.
- **The persona is prompt text, not a profile row.** `agent_profiles` exists and
  injects role guidance, but it selects by role, not by department, so a
  department's persona travels inside its brief. Making it a real profile is a
  change in `ai-router`, not in this module.
- **No revision round.** When the reviewer refuses, the task is `held` and he
  decides: the page puts the objective back in the box for an edit and a resend.
  Automatic revision (only the departments whose part was refused) is the next
  step, and it belongs in `agent_team` where the review rounds live.
- **One company per person.** No teams of people, no sharing, no cross-user
  review.

## The departments keep working after the page closes

The first version ran a department inside the request that sent the task, which
made the company a form: close the tab and nothing moves. That is fixed by
riding on the task queue the product already runs.

- Sending a task routes it, saves it as `working`, and queues one ordinary
  `brain_task` job per department (`queueCompanyParts`). The job's payload
  carries the company task id, the department key, and the department's brief
  (`partObjective`), which is the only thing that department's turn knows: the
  persona, its own part, and the rule that it writes its part and nothing else.
- The worker runs it like any other turn, so credits, tools and approvals are
  the ones that already exist. A retried request cannot queue a department
  twice: the idempotency key is the company task and the department.
- The company task closes in `settleOpenCompanyTasks`, which the existing
  `agent-task-scheduler` tick calls: it reads the parts of every `working`
  company task, and once all of them are terminal it joins, reviews and writes
  the result with the same `closeCompanyTask` the inline path uses. Half-finished
  work is left alone, not closed.
- The page polls while anything is `working`, so a task he sent and walked away
  from is finished when he comes back.

The one point of coordination with the tasks lane is a few lines in
`supabase/functions/agent-task-scheduler/index.ts` (`settleCompanyTasks`, called
on both the idle and the busy path). No new timer, no second queue, no change to
the worker.

## The day book (piece 1 of the bigger shape)

He opens the company at 11pm and has to answer "what did the company actually
do today" in ten seconds. That is the test the day book is built to, not
completeness.

The shape on the page: one headline for the day, then the manager's orders with
their times, then each desk under its order with three things kept apart, what
it was told, what it organised, and what it actually did, plus how long it took
and, if the reviewer refused it, the reason. A desk that did nothing is not an
empty row: the desks with no work are named in one line at the end.

- `company_orders`: one row per order, with his day (`YYYY-MM-DD` in Cairo), the
  manager's instruction in his words, the status and the close time.
- `company_assignments`: one row per desk per order, unique on
  `(order_id, department_key)` so a retried send cannot write a second row. It
  holds the brief the desk was given, what it organised, what it did, its
  status, the reviewer's note, and its start and finish so the duration is a
  subtraction rather than a guess.
- `daybook.ts` holds every rule and is tested with no database: the Cairo day,
  the split between a reply's plan and its work, the fold from a finished task
  into the rows, and the day view with its headline and its idle desks.
- The brief now asks a department for `الخطة:` then `الشغل:`, so "what it
  organised" is what the desk wrote rather than something we inferred. A reply
  with no plan leaves that column empty instead of inventing one.
- The order is written **before** the parts are queued: the order happened
  either way, and a record that only exists when the queue accepts it would hide
  exactly the case he needs to see.

Not there yet: a send is not idempotent across a retry of the whole request (the
task id is fresh each time, so a retry appears as a second order rather than
being folded into the first). That belongs with piece 3, where a scheduled send
needs the same property.

## The 8pm report (piece 4)

At 20:00 in Cairo the day book is said out loud, in his chat, and on Telegram
when he has linked it.

The message is not a second summary. `report.ts` takes the `DayBook` object the
page renders and turns it into text, so the page and the message cannot say
different things: the headline in the message is the page's headline string,
character for character, and a test asserts exactly that.

What it says, in the order he needs it:

- the headline sentence first;
- then each order with its time and status, and under it one line per desk:
  who, what state, how long when we saw it start, and the first line of what it
  did;
- a stopped desk carries the reviewer's sentence verbatim, prefixed "المراجع
  قال" so it is clear whose words they are. When the reviewer named a finding,
  that sentence is the whole line. When he refused without naming anything, the
  line adds what would unblock it, which in that case is asking him. The
  findings ride on the desk row (`company_assignments.review_codes`) so the
  report can tell the two apart;
- the departments with nothing to show, in one line;
- and last, the orders the manager is waiting on him for, in the manager's
  words. A held order is not in that list: it is waiting on a desk, and its
  reason sits where he can read it.

A day too long for one message drops the work excerpts first, then the least
important orders, says how many did not fit, and marks itself shortened. It
never drops a reviewer's reason.

### Sent once: the property, not the procedure

The property is what to hold on to, because the next person to touch this will
be deciding whether a second trigger is safe:

- The report for a company and a day exists at most once. Not "we try not to
  send twice" - there is no state in which two of them exist.
- A tick that loses the claim reads nothing. The expensive work does not happen
  and then get thrown away; it never starts.
- A day is not lost to a bad minute. If nothing at all was delivered, the claim
  goes back, and the next tick inside the window may try again.

How that is kept: `company_reports` holds one row per company per day (unique
`(company_id, day)`). The claim is inserted before anything is read, so the
first tick wins and every later tick sees the row and returns. A test asserts a
losing tick reads the day zero times. The app chat message is an ordinary
assistant message in a conversation titled "الشركة · <اسم الشركة>", written with
the same columns the answer writer fills. Its request id is a name-derived
(version 5) uuid built from the company and the day - the column is a uuid, not
text, so the readable form never reaches it - and the same company and day
always derive the same id, which the unique index refuses the second time. Even
a lost claim therefore cannot produce two copies.
Telegram gets the same words through the existing `deliverMessage`, and a
missing link records `not_linked` without stopping the app chat.

It rides on `agent-task-scheduler`'s idle path rather than a timer of its own,
and does nothing outside 20:00-20:29 Cairo.

The migration is `20261213090000_virtual_company_reports.sql`; its rollback
lives in `supabase/rollbacks/`, because `supabase/migrations` is read by every
runner that applies migrations and a `*_rollback*` file there is one push away
from executing against the database. A test fails if one ever appears there.

## The shapes

    Company  { id, name, field, sector, manager, reviewer, coordinator, departments[9] }
    Department { key, name, agentName, owns, persona, skills[], toolScopes[], keywords[] }
    RouteDecision { departmentKeys[], triage, reason, confidence, considered[] }
    CompanyTaskResult { id, objective, route, status, stages[], work[], answer, review, caveat, budget }
    status: working | done | held | triage | failed

`skills` are real ids from the skills catalog (`content.write_post`,
`site.build_page`, `document.excel`, ...), so a department can only claim a skill
that exists. `toolScopes` are narrowed by the team: a department asking for a
tool the company does not have is refused before any call is spent.

## The endpoint

`POST /functions/v1/company` with the user's Bearer token:

    { action: "create", name, field }  -> { company }
    { action: "state" }                -> { company | null, tasks[] }
    { action: "task", objective }      -> { task }

`supabase/functions/_shared/company/handler.ts` holds the rules and is tested
against a memory store; `supabase/functions/company/index.ts` is the thin HTTP
and Supabase glue. Persistence is two tables, `company_rosters` and
`company_tasks`, owner-only under RLS, written by the function with the service
role (`20261213040000_virtual_company.sql`, with a rollback beside it).

The migration is additive and idempotent on purpose, because it will be applied
to a live project that already holds his data: it creates two tables and touches
nothing that exists, every create is guarded, both policies are dropped before
they are created, and the status constraint is dropped and re-added so an older
definition is healed rather than left behind. Six checks read the SQL and assert
that, including one that the statuses in the constraint are exactly the statuses
the TypeScript type allows.

## Looking at it without deploying

    deno run --allow-net --allow-read --allow-env scripts/company-preview.ts
    # http://localhost:8099/company/

The preview serves the real page and the real modules. It stands in for exactly
two things that are not running on a laptop: the function host and the model
behind a department. The department writer in that script is scripted on
purpose, so what a screenshot shows is the page and the mechanism, not a model's
prose. `?empty=1` shows the create screen, `?open=<department>` opens a persona,
`?scroll=<px>` scrolls.

## Tests

    deno test --allow-read --no-check supabase/functions/_shared/company/*_test.ts

97 tests, several of them reading the migrations and the page itself. Every rule
was also proven by removing it and watching its test go red: the field dropped
from a persona, triage handing the task to a department, the reviewer put back
in the division, the price check removed, a refused deliverable reported as
done, a desk given a duration it never measured, the report writing its own
headline, a stopped desk losing its reason, the claim ignored so the same day
sends twice, the claim kept after nothing was delivered, an unguarded column add
that would fail on a second run, and a rollback file left where migrations are
applied.
