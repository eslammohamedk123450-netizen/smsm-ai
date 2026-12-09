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
| Planning | next | the tasks, the live skills | steps with a tool per task, and a revision when a step fails | 1 + 1 revision | "هبدأ بكذا، وبعده كذا" |
| Acting | `agent/staged_loop.ts` (built) | the steps | a ledger of observations, behind the boundary | 0 | "بيدور في ملفاتك" |
| Review | next | the answer, the note's `done`, the ledger | pass, or what is wrong with it, before anyone sees it | 1 | "براجع الرد قبل ما أبعته" |
| Coordinating | next | the organised tasks, what may run together | worker results merged into one ledger | 0 to 1 | "بشغّل 3 شغلات مع بعض" |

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

## Status

Built and tested now: the boundary, organising, thinking, and the step stream (`agent/steps.ts`,
`docs/agent-steps.md`). Next: planning with one revision, review against the note's `done`, then
coordinating, then the composer that runs the stages in order inside `staged_loop.ts`.

## Where the site builder sits

`design.website` is in the registry but catalog-only: its Studio dependency (its own tables, bucket
and metering) is not mapped on this platform yet, so the loop cannot call it. The order that works is
this head first, because building a site is a multi-step job with dependencies - content, layout,
build, deploy - which is exactly what organising and planning are for. When the site builder lands as
a family skill with its own allowlist, the head plans it and the boundary still stops at the
confirmation. Nothing about the site builder is faked to get there.
