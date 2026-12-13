# Integration permissions: transport, enforcement, date

What the agent may do with the person's connected accounts, where in the code that is made true, and
when it was last checked against the code.

Written against `release/v1` at `facf6508` with ai-router deployed at v275, on 2026-12-13. The line
numbers in this document are anchors to that tree; if the tree moves, re-read them before trusting one.

## How to read a row

Every row carries three things, and a row missing one of them is not a rule:

| Column | What it means |
| --- | --- |
| **Transport** | What actually runs the action: `composio`, `github-app`, `vault`, `device-bridge`, or `skill`. |
| **Enforcement point** | The file and function that refuses the action when it should not run. |
| **Verified** | The date someone last read that code and confirmed the row. A row without a date is a claim nobody can age. |

A row with no enforcement point is a wish. If the only thing making a rule true is a sentence in a
prompt, the row says so in the enforcement column, in those words.

---

## ملخص بالعربي

كل إجراء على حساباته المتصلة واقع في واحدة من تلات حالات: **يعمل لوحده** في القراءة بس، **يسأله
الأول** في أي حاجة تكتب أو تعدّل أو تمسح أو توصل لحد تاني أو تصرف فلوس، و**يقول له اعملها بنفسك** في
إعدادات حسابه وكلمة السر بس.

اللي بيتنفّذ فعلاً دلوقتي: قراءة جيميل ودرايف وكالندر، وإرسال إيميل واحد بس من جيميل، وقراءة جيت هاب
وأربع كتابات فيه (issue، تعليق، pull request، رفع ملف)، وإنشاء وتعديل ومسح حدث في الكالندر. مفيش
دمج ولا release ولا fork ولا مسح branch ولا تغيير إعدادات ريبو — الحاجات دي مش موجودة أصلاً مش
مؤجلة.

---

## The two hard rules

### 1. A write runs only from what the card showed

| Transport | Enforcement point | Verified |
| --- | --- | --- |
| `composio` (Gmail send) | `_shared/integration_policy.ts` `canonicalPayload()` + `evaluateIntegrationGate()`; the approved payload arrives as `connector_approval_payload` and is read at `ai-router/index.ts:3743`, `:4310`, `:4514`; a changed field refuses with `payload_changed_since_approval`. | 2026-12-13 |
| `skill` (GitHub writes, calendar writes) | **Not enforced.** These run through `agent/orchestrator.ts:370-392`, which stops a `write` skill for confirmation and runs at most one write per loop. The preview is a preview; the executed arguments are not compared against it. | 2026-12-13 |

That second row is the honest shape of the rule today: **hard rule 1 is enforced on the `composio`
path and not on the `skill` path.** `validateWrite` at `ai-router/index.ts:4846` returns `ok` for
every tool that is not `connected_app.write`, so no skill write is ever compared to its preview; the
confirmed turn re-enters with the model's fresh arguments and nothing puts them beside the ones the
person saw. Anyone extending a skill that writes should treat this as an open hole rather than a
guarantee, and should not read the rule as covering all writes.

### 2. A destructive verb inside a benign-looking tool is still destructive

| Transport | Enforcement point | Verified |
| --- | --- | --- |
| `composio` | `DESTRUCTIVE_TOOL_FAMILIES` in `_shared/integration_policy.ts` classifies by the worst effect the selected tool can have, not by its name; the executor refuses a destructive action without `connector_confirm_object`. | 2026-12-13 |
| `github-app` | Not needed: no destructive route exists (see the GitHub section). The guarantee here is absence, not a check. | 2026-12-13 |

---

## The nine lines

Kept as principles. Each line names where it is enforced; where it is only a prompt sentence, it says
so.

| # | Rule | Enforced by | Verified |
| --- | --- | --- | --- |
| 1 | Reading only: done at once, no card, no stop. | The tier classifier in `_shared/integration_policy.ts`; reads never reach the executor gate. | 2026-12-13 |
| 2 | Anything that reaches another person: ask, showing the payload field by field. | `composio` writes: the card + rule 1. `github-app` writes (issue, comment, PR): the skill's `requiresApproval` and the orchestrator stop. | 2026-12-13 |
| 3 | Deleting, editing and writing are allowed with strict explicit confirmation. | The approval card and the executor gate for `connected_app.write` in `ai-router/index.ts`. | 2026-12-13 |
| 3b | Anything with no way back adds a second, separate confirmation naming the exact object. | `destructiveConfirmationQuestion()` and `connector_confirm_object`, `composio` only. No `github-app` action needs it because none is destructive. | 2026-12-13 |
| 4 | Anything that spends money or credits: ask, always. | Doctrine only. No payment tool is wired, so nothing enforces it yet. | 2026-12-13 |
| 5 | Anything that changes his own account or identity: ask. | Doctrine only; `github-app` has no settings route, and account changes are hand-back. | 2026-12-13 |
| 6 | An unclassifiable write is refused, never attempted. | `evaluateIntegrationGate()` fails closed; the executor refuses without an allowing verdict. | 2026-12-13 |
| 7 | A write runs only from the payload the card showed. | See hard rule 1: true for `composio`, not true for `skill`. | 2026-12-13 |
| 8 | A destructive verb inside a benign-looking tool is still destructive. | See hard rule 2. | 2026-12-13 |
| 9 | When it gets something wrong: apologise, say exactly what it did, revert it if it can, and say so if it cannot. | `APOLOGY_RULE_AR` in `_shared/integration_policy.ts`, carried into the planner prompt. Prompt-level only. | 2026-12-13 |

---

## Transport: `composio` (the vendor)

What it runs: Gmail, Google Drive, Google Calendar, through allowlisted tool slugs
(`_shared/composio.ts` `isComposioToolAllowed`, prefix allowlists per toolkit).

| Action | Outcome | Enforcement point | Verified |
| --- | --- | --- | --- |
| Search and read mail, read a thread, list and download attachments | act | Read allowlist in `_shared/composio.ts`. | 2026-12-13 |
| Send mail (`gmail.send`) | ask, from the card's payload | The only entry in `APPROVED_WRITE_SLUGS` (`_shared/composio.ts:592-594`); `runComposioApprovedWriteTask` checks shape, builds arguments from the tool's schema, spends the approval only after those pass, then calls `GMAIL_SEND_MESSAGE`. | 2026-12-13 |
| Any other Gmail write (draft, reply, archive, label, delete) | refused | No slug in `APPROVED_WRITE_SLUGS`, so the call returns `no_approved_write_path` (`_shared/composio.ts:641-644`). | 2026-12-13 |
| Search, read, download Drive files | act | Read allowlist. | 2026-12-13 |
| Any Drive write (upload, share, permission, delete) | refused | No Drive write slug is allowlisted; `no_approved_write_path`. The Drive skills declare zero write skills. | 2026-12-13 |
| List events, search, free/busy | act | Read allowlist. | 2026-12-13 |
| Create, update, delete an event | ask | `skills/families/calendar.ts` declares `effect: "write"` + `requiresApproval`, and runs `GOOGLECALENDAR_CREATE_EVENT` / `_UPDATE_` / `_DELETE_` directly through `runWorkspaceTool`. Guests require `attendees_approved_by_user` to be true. Not the approved-payload path. | 2026-12-13 |

The mapping between card fields and vendor arguments is declared per slug in
`_shared/connector_families/`: `gmail.ts` (no mapping needed), `googlecalendar.ts` (`guests` →
`attendees`, `title` → `summary`). `googledrive.ts` and `github.ts` declare nothing, and `github.ts`
is now unreachable — the GitHub skills left this transport.

The `composio` rows above are the ones that move first: they are re-verified when the tap lands, since
the approved-payload read in `ai-router/index.ts` and `APPROVED_WRITE_SLUGS` are exactly the two places
that commit touches.

---

## Transport: `github-app` (our own app, our own token)

The connection is ours. `github-connect` sends the person to GitHub's install and authorize screens
behind a single-use connect token redeemed by `connect-exchange`, exchanges the code server-side, and
stores the resulting token in Vault. `_shared/github_app.ts` holds the app JWT, the code exchange and
the revocation calls.

| Action | Outcome | Enforcement point | Verified |
| --- | --- | --- | --- |
| Search repos and code, read a repo, a file, branches, commits, releases, issues, comments, PRs | act | `GITHUB_ROUTES` in `skills/lib/github_rest.ts:23-41` — an explicit route table, no model choice of tool. | 2026-12-13 |
| Create an issue | ask | `skills/families/github.ts:861` `effect: "write"`, `requiresApproval: true`; orchestrator stop. | 2026-12-13 |
| Comment on an issue | ask | `skills/families/github.ts:915`, same. | 2026-12-13 |
| Create or update a file (a commit) | ask | `skills/families/github.ts:967`, same. The skill refuses a path that would fall back to the default branch. | 2026-12-13 |
| Create a pull request | ask | `skills/families/github.ts:1064`, same. | 2026-12-13 |
| Disconnect | — | `github-connect` revokes at GitHub first and marks the row revoked only after that worked. | 2026-12-13 |

No shared deployment token and no fallback: the skills use the person's own token from Vault
(`skills/lib/github_api.ts`), so nothing can land in a repository that is not his.

### The GitHub write surface, in full

Four routes: **create issue, create issue comment, create pull request, create or update file
contents**. There is no route for merge, release, fork, delete branch, or repository settings. That
is not a gap to fill; it is the design. See "Absent by design" below.

---

## Transport: `vault`

Secrets the person deposits, and the rule that a value never reaches a model.

| Action | Outcome | Enforcement point | Verified |
| --- | --- | --- | --- |
| List what secrets exist, what each may be used for, how often it was used | act | `vault.list` in `skills/families/vault.ts`; metadata only, no values (`_shared/user_vault.ts` `listUserVaultEntries`). | 2026-12-13 |
| Mint a link so he can deposit a secret himself | ask | `vault.request_secret`, `requiresApproval: true`; one-time link, default TTL 30 minutes, maximum 500 uses. | 2026-12-13 |
| Ask permission to use one secret for one action | act | `vault.request_permission`; produces a link he answers, mints nothing. | 2026-12-13 |
| Use a secret | — | `useUserSecret()` (`_shared/user_vault.ts:358`) calls `suly_service_vault_use_secret`, which raises unless the caller is the service role. The value is returned to the call site and nowhere else; there is deliberately no read-a-value tool. | 2026-12-13 |

The capture and permission pages are served from `https://solina.suly.cloud` (`/vault`,
`/vault-permission`); the base comes from `SULY_PUBLIC_WEB_BASE_URL` and falls back to that host.

---

## Transport: `device-bridge` (ربط الكمبيوتر)

A machine pairs once and stays connected; the agent can ask it to run something.

| Action | Outcome | Enforcement point | Verified |
| --- | --- | --- | --- |
| Pair a computer | — | A pairing code from a 32-character alphabet without look-alikes, valid 10 minutes. | 2026-12-13 |
| Run anything that changes the machine | ask, in the chat | `_shared/device_bridge/core.mjs`: every job waits for an approval card; approval TTL 10 minutes; job lease 90 seconds; output capped at 200 KB. | 2026-12-13 |
| Run a read-only action | act | The machine's own `bridge/policy.json` names the read-only actions, and **the machine's policy wins over anything the server says**. | 2026-12-13 |

`device-relay` supplies the identity, the Postgres rows (`suly_device_*`) and the chat card; the
protocol is the same file the local relay runs, so a bridge built against one works against the other.

---

## Transport: `skill`

Every skill in `ai-router/skills/` that produces content for the person who asked is **act**:
documents, PDFs, summaries, CVs, study material. Nothing external changes.

| Rule | Enforcement point | Verified |
| --- | --- | --- |
| A skill that declares `effect: "write"` stops for confirmation | `agent/orchestrator.ts:370` — returns `needs_confirmation` with a preview. | 2026-12-13 |
| A write never repeats inside one loop | `agent/orchestrator.ts:392` — a second write in the same turn is refused. | 2026-12-13 |
| A write's payload is checked before the stop | `validateWritePayload` hook in the orchestrator; an invalid payload is rejected with `invalid_write_payload`. | 2026-12-13 |

What this transport does **not** do: compare the executed arguments against the previewed ones. That
is the open half of hard rule 1.

---

## Absent by design

These are not deferred, softened, or waiting on a slug. They cannot happen, and a doctrine that
listed them with a confirmation flow would teach a reader that they exist.

- **GitHub:** merge, release, fork, delete branch, repository settings, collaborators, secrets. No
  route in `skills/lib/github_rest.ts`.
- **Google Drive:** every write. No Drive write slug, and no Drive skill declares `effect: "write"`.
- **Gmail:** every write except `gmail.send`. No other slug is allowlisted, and the mail skills
  declare zero write skills.
- **Web:** payment, checkout, form submission, signing in as him. No tool is wired.
- **Credentials and account settings:** hand-back, always. The agent does not hold them and does not
  type them.

---

## Verification log

| Date | What was read |
| --- | --- |
| next | The `composio` rows get re-verified when the tap lands (payload read in `ai-router/index.ts`, `APPROVED_WRITE_SLUGS` in `_shared/composio.ts`). |
| 2026-12-13 | Rebased from `8e640218` onto `facf6508`; every anchor above re-read on the new tree and none had moved. |
| 2026-12-13 | `_shared/integration_policy.ts`, `_shared/composio.ts`, `_shared/connector_approval.ts`, `_shared/user_vault.ts`, `_shared/github_app.ts`, `_shared/device_bridge/core.mjs`, `ai-router/index.ts` (payload reads and executor gate), `ai-router/agent/orchestrator.ts`, `skills/families/{github,calendar,vault,drive,mail}.ts`, `skills/lib/github_rest.ts`, `github-connect`, `connect-exchange`, `device-relay`, `apps/mobile/src/features/chat/chat-service.ts`. Live: ai-router v275, composito-integration v16, github-app v3, github-connect v2, connect-exchange v2, device-relay v13. |
