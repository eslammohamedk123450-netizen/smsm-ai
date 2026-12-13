# Contributed skills: a link in, a proven skill out

ساهم في التغذية. A person pastes a link to a GitHub repo, a folder, or one skill file, gives the
skill a name, and it becomes a skill in his account. This note is the design and the guardrails, so
the next lane changes it on purpose rather than by accident.

## The path a link walks

1. **The link is read as one thing**: a repository, a folder inside it, or one file. GitHub only.
   Any other host is refused by the service's name ("we do not read Notion"), because "unsupported
   link" tells a person nothing. A branch name with a slash (`release/v1`) is resolved by folding
   path segments into the ref until GitHub answers.
2. **One text file comes back**: the file the link names, or inside a repo or folder the file that
   is meant to be a skill, `SKILL.md` first and `README.md` as the fallback. Caps: 256 KB, 12 s.
   A repo root is the most likely first paste, and a repo root rarely holds a playbook itself, so
   when its own file is not one, the tree is read once and the `SKILL.md` files inside it are
   offered by name. "Here are the skills in this repo" beats "no steps in this one".
3. **The file becomes a draft**: name, what it does, when it fires, a real example request, steps
   (at most 10), and the tools it names. A file with no steps, no description, a credential-shaped
   value, or an instruction that tries to change the assistant is refused with the reason.
4. **The tools are checked against the surface we actually give the planner**: the ids in
   `skills/registry-gate.ts` plus the agent's own tools. A playbook that names a tool we do not have
   is refused **by name** (`pdf.merge`, `Bash`), and a playbook that tries to bring an outside
   service or its own credential is refused as a new surface. It composes our tools; it does not
   mint one.
5. **The person sees the draft before it is added**, in his own language: what it does, when it
   fires, the steps, the tools, the source path and ref, and the exact request the test will run.
6. **The proof runs**, and only then does a skill exist.

## The proof

`proveSkill` runs the router's own retrieval (`searchLearnedSkills`) twice against the skill's own
trigger request:

- **green**: the skill is `active`. Retrieval must find it, and the context the planner receives
  must carry its name and every one of its steps.
- **red**: the skill is `pending`. Retrieval must find nothing, so the same assertion must fail.

Red is the half that makes this a proof. A check that also passes with the skill withheld proves
nothing about the skill, so a red run that passes refuses the skill instead of shipping it
(`red_passed`).

What it proves: the playbook is reachable for its own request, with exactly the tools it names, and
it is unreachable before it is proven. What it does not prove: that a model will follow the steps
well. That is the same boundary every registered skill sits behind.

**«شغالة» is not a quality guarantee.** It means the two runs passed: the skill is found for its own
request, its steps reach the planner, and it was unreachable before it was proven. It says nothing
about how well the playbook does the job, and the page must not imply otherwise.

## Lifecycle a person sees

| state | meaning |
|---|---|
| `drafted` | read and validated, not proven. No learned skill row exists, so no turn can reach it. |
| `proven` | its test ran and passed. It is live for this account, and it appears in «مهارات الناس». |
| `failed` | its test ran and failed. The failure is stored with it and shown with the skill. |

A contribution is community-visible by default, and the draft card says so in one line before
anything is added: this will appear to other people with your name and the source link. Nobody
should discover that afterwards.

The learned-skill row is written by the proof, not by the page: inserted as `pending` (which
retrieval never reads), flipped to `active` only after the green run passed. A run that dies in
between leaves a pending row that no turn sees.

## Where it lives

- `supabase/functions/_shared/contributions/` — link, fetch, parse, tools, proof, store, flow, tests,
  and `demo.ts` (a real run against real links).
- `supabase/functions/contributions/` — the function the page calls: `draft` and `prove`.
- `supabase/migrations/20261213020000_skill_contributions.sql` — the table, the owner policies, and
  three functions: my contributions, everyone's proven ones (name only, never a user id), and
  discard (which archives the learned skill with it).
- `marketing/solina/contributions/index.html` — the page: the paste form, the draft, the proof
  result, my skills, and the community list.

## Still open

- The function is not deployed yet. Until it is, the page says so instead of pretending.
- The bottom bar keeps four destinations and one «المزيد» entry, and this page lives in the sheet
  that entry opens. The other pages still carry four items and need the same sheet; the site lane
  owns them.
- Nothing is published. Publishing is the owner's word (`.publish/approve`).
