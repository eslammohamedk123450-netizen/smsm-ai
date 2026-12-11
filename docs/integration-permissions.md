# Integration permissions: act, ask, or hand back

What the agent may do with the user's connected accounts, why each action lands where it does, and
what the runtime enforces versus what the model is only told.

Shipped 2026-12-09 on `feat/integration-policy`. He told us at 15:39:55 that he will not be making
this class of decision, so the six numbered lines and the two hard rules below are the shipped
defaults. He corrects by number; every default is marked in code (`ourDefault: true`) with the
question it answers, so a correction is a one-line change plus its test.

Corrected 2026-12-11 against the live code: the client now sends the approved payload, Google
Calendar is wired through Composio, and the `gmail.send`-only slug limit is stated with what it
actually does to a Drive or GitHub write. The two gaps that are still open are named below and are
not doc work.

Rules: `supabase/functions/_shared/integration_policy.ts`. Tests: `integration_policy_test.ts`.

---

## ملخص بالعربي

كل إجراء على حساباته المتصلة واقع في واحدة من تلات حالات: **يعمل لوحده** في القراءة بس،
**يسأله الأول** في أي حاجة تكتب أو تعدّل أو تمسح أو توصل لحد تاني أو تصرف فلوس، و**يقول له اعملها
بنفسك** في إعدادات حسابه وكلمة السر بس. الحذف والتعديل مسموحين بموافقة صريحة، ولو الحاجة مش ممكن
ترجع بيسأله سؤال تاني بالاسم بالظبط: «متأكد إنك عايزني أمسح الرسالة اللي بعتها لسارة يوم ٥ ديسمبر؟» والكارت اللي بيوافق عليه هو اللي بيتنفّذ بالحرف: لو البيانات اتغيرت بعد
الموافقة، ما بيتنفّذش. والفعل الخطير المستخبي في أداة شكلها بريء (زي أداة «كتابة» تنفّذ حذف أو دمج)
بيتحسب خطير زي ما هو.

---

## The two hard rules

These are not tiers. They hold inside every tier.

### 1. A write runs only from the payload the card showed

Field by field. If the recipient, the subject, the body, the guest list or the amount changes
between the card and the execution, the write is refused and a new approval is needed. An approval
never covers a payload it did not show.

`canonicalPayload()` puts a payload into a form two runs can compare exactly: keys sorted, strings
trimmed, string arrays sorted, so field order or a stray space can never fake a match.
`payloadUnchanged()` compares, and the gate refuses with `payload_changed_since_approval` when they
differ. Tests cover a changed recipient, one added sentence, one more guest and a bigger amount.

**Status: wired on both sides.** The write path has a second route,
`runComposioApprovedWriteTask`, that takes the payload instead of the free text:

1. the action comes from the classifier rule for the request, not from a search over the words;
2. the payload must be exactly the shape pinned below, or the call refuses and names the field;
3. the arguments are built from the payload against the tool's own published input schema
   (`buildToolArguments`), and a required argument with no approved value refuses and names it;
4. the one-time approval is spent only after all of that passes, so a refusal never burns an
   approval;
5. the tool slug is fixed per action (`APPROVED_WRITE_SLUGS`), and an action with no verified slug
   refuses with `no_approved_write_path` rather than running from free text.

`gmail.send` is still the only action with a verified slug (`GMAIL_SEND_MESSAGE`, the one write slug
this codebase allowlists by exact name), and that limit has a visible consequence: a Drive or GitHub
write that arrives with a payload is refused with `no_approved_write_path` and the Arabic line saying
the approved path has to be built first, instead of being executed from free text. Those two
families need their slugs before a card can carry them anywhere.

The client now sends the payload. `apps/mobile/src/features/chat/chat-service.ts` puts
`connector_approval_payload` on the request next to `connector_approval_request_id`,
`connector_approval_original_text`, `connector_approval_object` and `connector_confirm_object`, and
`ai-router` reads the payload and calls `runComposioApprovedWriteTask` when it is present, so the
card is the thing that runs.

What is still open: nothing forces a client to send it. A write that arrives without a payload falls
through to `runComposioWriteTask` on the free text, where only the request id and the original text
bind it (`_shared/connector_approval.ts`, migration `049`). The guarantee holds for every client that
sends the payload; the server does not yet refuse a payload-less write.

### The contract both sides build to

- **Request field:** `connector_approval_payload`, a JSON object: exactly the payload the approval
  card rendered, no re-shaping on the way out. The router canonicalises it; the client does not have
  to.
- **Compared against:** the validated write payload about to execute, passed to
  `evaluateIntegrationGate({ approvedPayload, payload })` as `payload`.
- **Refusal:** `reason: "payload_changed_since_approval"`, `allowed: false`, and the Arabic line
  «النص اللي هيتنفّذ اتغير عن اللي شفته في الكارت، فمش هبعته. راجع النص الجديد ووافق عليه من جديد.»
- **Canonical form:** `canonicalPayload()` in `_shared/integration_policy.ts`. Keys sorted at every
  level, strings trimmed, arrays of strings sorted, `undefined` keys dropped, `null` kept, numbers and
  booleans untouched, `JSON.stringify` with no spaces. Field order, a stray space and guest order can
  never fake a match; a different type (`250` versus `"250"`) is a different payload.
- **Parity:** `_shared/canonical_payload.fixtures.json` holds the byte-exact expected strings plus the
  pairs that must match and the pairs that must differ. A test pins the shipped function to it, and
  any second implementation (the mobile client, another edge function) should be pinned to the same
  file rather than inventing a second canonical form.

### The payload shapes, pinned

One shape per action, the same fields on the card, in the request and in the comparison. The vendor's
own argument names never appear in the payload: the mapper produces them at execution, from the
tool's published schema, and only through the declared alias table in
`_shared/approved_payload_arguments.ts`.

| Action | Required | Optional (card-only) | Declared values |
| --- | --- | --- | --- |
| `gmail.send` | `to`, `subject`, `body` | `cc` | |
| `gmail.delete` | `message_id` | `subject` | |
| `drive.share` | `file_id`, `email`, `role` | | |
| `drive.delete` | `file_id` | `name` | |
| `drive.permissions` | `file_id`, `email`, `role` | | `role`: reader, commenter, writer, remove |
| `calendar.timed_event` | `title`, `start`, `end`, `guests` | `all_day` | |
| `calendar.all_day_event` | `title`, `start`, `guests`, `all_day` | | |
| `github.commit` | `repo`, `branch`, `path`, `content`, `message` | | |
| `github.issue` | `repo`, `title`, `body` | | |
| `github.merge` | `repo`, `pull_number` | `method` | `method`: merge, squash, rebase |
| `github.fork` | `repo` | `organization` | |

- Calendar guests are `guests`, never `attendees`. A timed event must carry `end`; an all-day event
  carries `all_day: true` and no `end`.
- An optional field is for the card to name the object, not for execution. A missing one never
  blocks the action, and an empty one (`""`, `null`, `[]`) is dropped rather than sent.
- A declared value set refuses anything outside it: `unknown_field_value`, naming the field and the
  value.
- A field outside the shape refuses (`unknown_field`, naming it). A required field with no value
  refuses (`missing_field`, naming it). A payload is never trimmed to fit.
- Building the vendor call: every approved field must land on a property the tool declares, by the
  same name or through a declared per-slug mapping; a field the tool does not declare refuses
  (`field_not_in_schema`) instead of being dropped; a required property with no approved value
  refuses (`missing_required_argument`, naming the vendor field); a schema that cannot be read
  refuses (`schema_unavailable`) instead of guessing names.
- Values are copied untouched. No trimming, no `String()`, no default: an amount the card showed as
  `250` reaches the tool as the number `250`, and an amount the card never showed is refused, never
  defaulted.
- Validation happens before the stop: the card is only shown a payload that already passed the shape
  and argument checks, so the object the user approves is one that can actually run.

### The preview the card renders

The server builds the preview, and the client renders it. It never builds the binding string itself:
a string assembled on the client from its own preview would drift by a separator or a trimmed
subject, and every destructive action would then refuse with nobody able to say why.

| Field | What it is | Who uses it |
| --- | --- | --- |
| `payload` | the prepared payload: shape-checked, card-only empties already dropped | the card, and the call |
| `object` | the binding string, machine-shaped, e.g. `gmail.delete:18c2f9`, `drive.permissions:1AbC:a@x.com:remove` | the gate compares it; the client echoes it back |
| `object_display` | the same object in the user's words, e.g. «الرسالة «فاتورة نوفمبر» (رقم 18c2f9)» | the question says it, and nothing compares it |
| `effect` | the verb in the user's words, from the rule | the question |
| `question` | the whole second-confirmation question, built here | shown to the user as it is |
| `request_id` | the id the approval is bound to | the envelope the client builds, from one object |

The client sends `object` back in both `connector_approval_object` and `connector_confirm_object`. A
test proves the display form never satisfies the comparison, so the sentence a person reads can never
become the key that binds.

### The bridge: declared per-slug mappings

The card shape is ours. The vendor schema is theirs. The bridge between them is declared, per family
and per slug, in `_shared/connector_families/`: `gmail.ts`, `googledrive.ts`, `googlecalendar.ts`,
`github.ts`. It is reviewed and tested, never inferred from a name or a value, and never global: a
mapping declared for one slug does not apply to another slug, and a family that declares nothing
maps nothing.

| Family | Slug | Mapping |
| --- | --- | --- |
| `googlecalendar` | `GOOGLECALENDAR_CREATE_EVENT` | `guests` → `attendees`, `title` → `summary` |
| `gmail` | `GMAIL_SEND_MESSAGE` | none: the card's names are already the vendor's names |
| `googledrive` | none declared | no Drive write slug is allowlisted by exact name yet |
| `github` | none declared | no GitHub write slug is allowlisted by exact name yet |

A card field with no declared mapping, in a schema that does not use that name, still refuses with
`field_not_in_schema`. That keeps the no-guessing rule while letting a real vendor schema differ from
a human-readable card.

### 2. A destructive verb inside a benign-looking tool is still destructive

The write path picks a tool from the request text, so one approval could land on a tool that
deletes, trashes, opens a file to the world or merges code while the request read like a small
favour. The tier is decided by the worst effect the selected tool can have, not by its name.
`DESTRUCTIVE_TOOL_FAMILIES` names the families found in this codebase, and a test fails if one of
them is ever reachable through a generic write approval:

| Family | Tier | Why it is dangerous |
| --- | --- | --- |
| `GMAIL_DELETE_*`, `GMAIL_TRASH_*`, `GMAIL_*_TRASH` | ask + second confirmation | A trash move and a permanent delete look identical in the request text. |
| `GMAIL_*FILTER*`, `GMAIL_*FORWARDING*` | ask + second confirmation | A filter or forwarding rule silently moves his mail somewhere else from then on. |
| `GOOGLEDRIVE_*PERMISSION*`, `GOOGLEDRIVE_*SHARE*` | ask + second confirmation | Changes who can read his file, including anyone with the link. |
| `GOOGLEDRIVE_*DELETE*` | ask + second confirmation | Removes his file, and it disappears for everyone it was shared with. |
| `GITHUB_MERGE_*`, `GITHUB_*RELEASE*` | ask + second confirmation | Ships code to a shared branch or a published release. |
| `GITHUB_*FORK*` | ask + second confirmation | Republishes his source in another namespace. |

Before this change all six were reachable: the Composio write allowlist covers them, so a request to
delete a message, share a file or merge a branch could select the matching tool after one approval.
They are still reachable now, but only through the destructive path: the approval, then the second
confirmation on the exact object. That is what makes "ask before delete" mean something instead of
being a card the user clicks through.

## The nine lines

One line per rule, each with the example that makes it obvious. He corrects by number. Line 3 was
his correction, in his own words: deleting, editing and writing are not handed back.

| # | Rule | Example |
| --- | --- | --- |
| 1 | Reading only: done at once, no card, no stop. | "هات آخر ٣ رسائل من سارة" |
| 2 | Anything that reaches another person (send, share, invite, comment, a commit someone will see): ask, showing the payload field by field. | "ابعت لسارة: الاجتماع اتأجل" |
| 3 | Deleting, editing and writing are allowed, with strict explicit confirmation. The card shows the exact object and the exact effect, and the yes is for that one operation. | "امسح الرسالة دي" |
| 3b | Anything with no way back (delete, revoke a grant, merge, release, fork, pay) adds a second, separate confirmation: one plain question that names the exact object and effect, and only his second yes on that same name runs it. | "متأكد إنك عايزني أمسح الرسالة اللي بعتها لسارة يوم ٥ ديسمبر؟" |
| 4 | Anything that spends money or credits: ask, always, whatever the amount. | "اشتري الحاجة دي" |
| 5 | Anything that changes his own account or identity (profile, credentials, connected accounts): ask. | "غيّر اسمي في البروفايل" |
| 6 | An unclassifiable write: refused, one short question, never attempted. | "شغّل الحاجة دي في الجيميل" |
| 7 | A write runs only from the payload the card showed; any change refuses and re-asks. | "الكارت قال 250 والتنفيذ بقى 500" |
| 8 | A destructive verb inside a benign-looking tool is still destructive. | "طلب صغير يختار أداة حذف يبقى حذف" |
| 9 | When it gets something wrong: apologise, say exactly what it did, and revert it if it can. If it cannot revert it, say so plainly. No pretending, no quiet cleanup. | "مسحت الرسالة الغلط: دي كانت رسالة سارة يوم ٥ ديسمبر. رجّعتها من السلة." |

## The sorting test

| What the action touches | Outcome | Why |
| --- | --- | --- |
| His own data, read only | **act** | The connection is a grant he made once. Reading changes nothing, reaches nobody, spends nothing. Asking again is noise. |
| Anything that writes, edits, deletes or reaches another person | **ask** | It is describable field by field, and it is his to approve for that one operation. |
| Anything he cannot undo from the app (delete, revoked grant, merge, release, fork, payment) | **ask**, then a **second confirmation** | The approval covers the operation; the second yes covers this exact object. Two steps, because the consequence does not come back. |
| His credentials and account settings | **hand_back** | The agent does not hold them, so it tells him the exact steps and stops. |

Three properties follow, and the code keeps all three:

- **The most restrictive tier wins.** "هات آخر رسالة من سارة وامسحها" is a delete, not a read.
- **Fail closed.** An action the policy cannot classify is never executed as a write.
- **An approval is not a master key.** A destructive action does not execute on the one-shot
  approval alone: it needs the second yes, on that exact object, after the approval.
- **The most restrictive tier wins, and a destructive ask outranks a plain ask.** "ابعت إيميل
  وامسح الرسالة القديمة" is a delete, so it takes the second confirmation too.

## Per-integration tables

### Gmail

| Action | Outcome | Why |
| --- | --- | --- |
| Search mail, read a thread, list attachments, download an attachment | act | His own mailbox, read only. |
| Create a draft | ask (our default) | It writes into his mailbox. Nothing leaves the app, so one yes is enough. |
| Reply, forward, send | ask | The message leaves the app as his words to a real person. |
| Archive, label, mark read | ask (our default) | It changes where his mail lives. Reversible, nothing leaves. |
| Delete, trash, discard | ask, then a second confirmation | Allowed with explicit confirmation. A trash move and a permanent delete look identical in the request text, so the question names the exact message and the exact effect. |
| Account settings, password, forwarding address | hand_back | The agent does not hold or type his password. Credentials and account settings stay his to do. |

### Google Drive

| Action | Outcome | Why |
| --- | --- | --- |
| Search, open, read, download a file | act | His own files, read only. |
| Upload, create, copy, move, rename | ask (our default) | Writes into his storage. Nothing leaves the app. |
| Share with named people, with a role | ask (our default) | Fully describable (who, and in what role) and revoking it is one click. |
| Revoke access, change an existing permission, open a public link | ask, then a second confirmation | A permission change is allowed, and a public link cannot be un-copied once people have it, so the question names the file. |
| Delete, remove | ask, then a second confirmation | It removes his data, and a shared file disappears for everyone it was shared with, so the question names the file. |

### Google Calendar (wired through Composio)

| Action | Outcome | Why |
| --- | --- | --- |
| List events, search, read availability across a window | act | His own calendar, read only. |
| Propose an event | act | A proposal is text in the chat. Nothing is created and nobody is invited. |
| Create an event of his own | ask | It changes his own calendar only. |
| Invite anyone else (a guest, an attendee, an address) | ask (our default) | Fully describable (title, time, every guest, the note) and cancelling it is one click. |

### GitHub

| Action | Outcome | Why |
| --- | --- | --- |
| List repos, issues, pull requests; read a file | act | Read only. |
| Open an issue, comment | ask | Collaborators see it under his name. |
| Commit or push to a working branch | ask (our default) | He reviews the change, and a working branch is reversible. |
| Merge, release, delete a branch | ask, then a second confirmation | A merge ships code to a shared branch; undo is another commit, so the question names the pull request. |
| Fork | ask, then a second confirmation | A fork republishes his source in another namespace and copies cannot be recalled; the question names the repository. |
| Repo settings, visibility, collaborators, secrets | hand_back | That is his account, not something an agent changes. |

### Web

| Action | Outcome | Why |
| --- | --- | --- |
| Search, read a public page, open a link he sent | act | Nothing of his is touched. |
| Pay, buy, order | ask, then a second confirmation (our default) | Money is his to approve every time and cannot be undone from the app; the card must show merchant, items, amount and currency, and the question names them back. No payment tool is wired yet, so this is doctrine until one is. |
| Submit a form or an application | ask | It sends his details to someone else. |
| Sign in as him, use his password or session | hand_back | A session as him is his credentials. |

### Internal skills

Every skill in `ai-router/skills/` produces content for the person who asked: documents, PDFs,
summaries, CVs, study material. Nothing external changes and nothing is spent, so all of them are
**act**. `assertSkillRegistry()` throws if a skill ever declares `effect: "write"`.

## The words the agent uses

**act** - no permission talk. The answer is the answer.

**ask** - the exact payload in the chat first: recipient, subject, full body, or the guest list and
time, or the merchant and amount. The chat message is the preview of record, because the approval
payload the client sends today carries only the toolkit.

**ask, then a second confirmation** - for a destructive or irreversible action, the card shows the
exact object and the exact effect, and after the approval comes one plain question that names that
object back:

> متأكد إنك عايزني أمسح الرسالة اللي بعتها لسارة يوم ٥ ديسمبر؟ الإجراء ده مش ممكن يترجع، ومحتاج «أيوه» تانية على الاسم ده بالظبط.

Nothing runs on the approval alone. The second yes must name the same object; a different object, or
no answer, means nothing happens and the question stays open.

**hand_back** - one shape, always:

> ده مش من حقي أعمله بنفسي.
> <the exact steps>

then stop. No offer to do it later, no "shall I?". Only three actions are left here: his account
settings, his credentials, and a session signed in as him.

| Action | What he is told |
| --- | --- |
| `gmail.account` | من إعدادات حساب Google → «الأمان» أو «كل الإعدادات» تعمل التغيير بنفسك. مش بحتفظ بكلمة السر ولا بغيّرها. |
| `github.settings` | من صفحة الريبو على GitHub → «Settings» تغيّر الظهور أو المتعاونين بنفسك. |
| `web.signin` | افتح الموقع وسجّل الدخول بنفسك. مش بكتب كلمة السر بتاعتك ولا بفتح جلسة بحسابك. |

**When it gets something wrong** - line 9, and the same words in both policies:

> لو غلطت في حاجة: اعتذر، قول بالظبط عملت إيه، وارجّعها لو تقدر. لو مش قادر ترجّعها، قول كده بصراحة من غير ما تجمّلها.

## What the runtime enforces

| Where | What it does |
| --- | --- |
| `_shared/integration_policy.ts` | The rules, the classifier, `evaluateIntegrationGate()`, `destructiveConfirmationQuestion()`, `canonicalPayload()`, `DESTRUCTIVE_TOOL_FAMILIES`, `APOLOGY_RULE_AR`/`APOLOGY_RULE_EN`. |
| `ai-router/index.ts`, agent branch | Computes the verdict from the user's own message before any tool is offered. A hand-back or unclassified action turns the connector tools off and answers with the hand-back text. A destructive action is offered so the card can be shown, and still cannot run on one approval. |
| `ai-router/index.ts`, `executeToolImplementation` | Second gate at the executor: `connected_app.write` is refused unless the verdict allows it, even with an approval in hand. It reads the card's exact object from `connector_approval_object` and the second yes from `connector_confirm_object`; both absent means a destructive action refuses with `destructive_confirmation_required`. |
| `ai-router/index.ts`, `plannerPolicy` | `buildPlannerIntegrationPolicy()`: the three tiers, the destructive second confirmation, the payload rule, the hidden-destructive rule, the apology-and-revert line, and every hand-back step. |
| `_shared/identity_context.ts` | `buildChatIntegrationPolicy()` rides with Agent mode only; plain chat does not advertise connected-app rules. |
| `ai-router/agent/orchestrator.ts` | A `write` tool pauses for confirmation, and a write never repeats inside one loop. |
| `_shared/connector_approval.ts` + migration `049` | An approval is bound to the exact request id and original text, and is consumed atomically before the external call. |
| `_shared/composio.ts` | Read and write slugs are allowlisted by prefix, so a read can never select a send tool. |

## What is wired today, and what is only declared

| Integration | Runtime today |
| --- | --- |
| Gmail | Wired through Composio: read and write tools, allowlisted slugs, one-shot approval. `gmail.delete` is a destructive ask, so it needs the second confirmation as well. |
| Google Drive | Wired through Composio: read and write tools, allowlisted slugs, one-shot approval. `drive.delete` and `drive.permissions` are destructive asks and need the second confirmation. |
| GitHub | Wired through Composio: read and write tools, allowlisted slugs, one-shot approval. `github.merge` and `github.fork` are destructive asks and need the second confirmation. |
| Web | Wired: `web.search` (Tavily) and page reading for skills. No form and no payment path exists, so `web.pay` and `web.form` are doctrine with nothing behind them. |
| Google Calendar | Wired through Composio: `googlecalendar` is in `COMPOSIO_TOOLKITS`, and `ai-router/skills/families/calendar.ts` carries the skills with the three tiers, registered through `skills/all.ts`. Listing, search and availability are act; create, update and delete are approve; sharing a calendar or deleting one is hand_back. Every skill refuses and says so when no calendar account is connected, and each write forces `send_updates="none"` and `create_meeting_room=false` so Composio's own defaults cannot email people. |

### Quarantined, not deleted

`ai-router/agent/executor.ts` can send Gmail, reply and create calendar events with guests using raw
environment tokens, with no approval and no tier. Nothing imports it, and nothing imports
`agent/loop.ts` which imports it. It carries a quarantine note and a test fails if any file starts
importing either one.

## The defaults we own

Put to him, answered with "you judge". Each is `ourDefault: true` in code with the question it
answers.

| Rule | Default | The question it answers |
| --- | --- | --- |
| `gmail.draft` | ask | Is a draft an act (leaves nothing, reaches nobody) or an ask (writes into his mailbox)? |
| `gmail.archive_or_label` | ask | Is archiving an ask (reversible, stays in his account) or a hand-back? |
| `drive.create` | ask | Is uploading into his own Drive an ask, or a hand-back like a delete? |
| `drive.share` | ask | Is granting a named person access an ask with recipient and role pinned, or a hand-back? |
| `calendar.invite` | ask | Is an invitation an ask with every guest listed, or a hand-back because it reaches another person? |
| `github.commit` | ask | Is a commit to a working branch an ask, or a hand-back like a merge? |
| `web.pay` | ask | Is a payment an ask with the amount pinned, or a hand-back? |

## Where this is stricter than the nine lines

Each is deliberate, and each is a one-line change if he says otherwise.

1. **A delete runs only through the two-step path, never on one approval** (line 3 allows it with
   strict explicit confirmation). Reason: the write path picks the tool from the request text, so one
   approval could select `GMAIL_DELETE_MESSAGE` rather than a trash move. The question names the exact
   message, and the second yes binds to that name, so the object is pinned even when the tool is not.
2. **Credentials and account settings stay hand back, not ask** (line 5 says account and identity
   changes are ask). Reason: the agent has no tool that should ever type his password, and connecting
   an account is his own OAuth click. The rule is "here are the steps", not "shall I?".
3. **A revoked grant and a public link are destructive asks, not plain asks** (line 2 makes a share
   an ask). Reason: a named grant is enumerable and revocable, a public link is not once people have
   copied the file, so both take the second confirmation on that file.
4. **A payment takes the second confirmation too** (line 4 says ask). Reason: money cannot be undone
   from the app, and the question names the merchant and the amount back.
5. **A destructive ask outranks a plain ask in a mixed request.** Reason: the same rule that makes
   "read and delete" a delete. "ابعت إيميل وامسح الرسالة القديمة" takes the second confirmation, so the
   easy half cannot carry the hard half through.

## How these tests were proved

A test counts only once it has been seen to fail. Each mutation below was applied to the source, the
suite was run, and the listed test failed. The source was restored and the suite went back to green.

| Mutation | Test that caught it |
| --- | --- |
| A destructive ask returns `allowed: input.approved` | a delete is allowed, and only after a second confirmation names the exact message |
| The confirmation question stops naming the object | a delete is allowed... ; revoking access and opening a file to the world are destructive asks |
| A second yes on a different object is accepted | a delete is allowed, and only after a second confirmation names the exact message |
| A delete goes back to hand_back | six tests, including a delete is allowed... and every destructive rule can name its exact effect |
| The apology line is dropped from the chat policy | the chat policy is in the user's language and names the three cases |
| A destructive ask stops outranking a plain ask | a mixed request takes the most restrictive tier |
| A hand-back action keeps `offer: true` | a hand-back request leaves the write tool unavailable to the planner |
| A destructive ask is not offered to the planner | a destructive ask is offered so the card can be shown, and still cannot run on one yes |
| The classifier returns the first match instead of the most restrictive | a mixed request takes the most restrictive tier (and two others) |
| An unclassified write returns `allowed: true` | an unclassified write never runs |
| The ask tier returns `allowed: true` without approval | a send asks for that one message and runs only with its own approval |
| The planner policy drops the hand-back list | the planner policy states all three outcomes and every hand-back step |
| The delete rule loses its steps | a delete never executes... ; every rule carries what its tier requires |
| The chat policy stops naming the hand-back case | the chat policy is in the user's language and names the three cases |
| `connected_app.write` stops requiring approval in the registry | the agent loop stops an unapproved write before it executes |
| The permission rules are added to plain chat mode too | the identity prompt carries the rules in agent mode only |
| `gmail_actions` is registered as a tool | the legacy tool schemas cannot be registered without a tier |
| A file imports the unguarded legacy executor | the unguarded legacy executor is not wired into any function |
| `payloadUnchanged` ignores the recipient | a write executes only from the payload the card showed |
| `canonicalPayload` stops sorting the guest list | a guest list and an amount are part of the approved payload |
| An invitation is moved back to hand_back | granting access and inviting people are asks with the payload pinned |
| A destructive family is moved to hand_back instead of the second confirmation | every destructive tool family is kept out of a generic write approval |
| A destructive family loses its `destructive` flag | every destructive tool family is kept out of a generic write approval |
| A field outside the shape is dropped instead of refused | a payload outside its shape refuses by name instead of being trimmed |
| A missing required argument is filled with an empty string | a required argument with no approved value refuses and names the field; no approved value is invented, defaulted or coerced |
| Approved values are coerced with `String()` on the way out | no approved value is invented, defaulted or coerced on the way to the tool |
| The timed calendar shape stops requiring `end` | a payload outside its shape refuses... ; the pinned shapes in the module are the shapes the fixtures carry |
| The gate compares the card payload with itself | the card's object is compared field by field and a missing field refuses by name |
| An empty card-only field is sent instead of dropped | a destructive action names its exact object, and a card-only field never blocks it |
| A declared value set stops refusing values outside it | a declared value set refuses anything outside it, naming the field |
| A mapping declared for one slug is applied to every slug in the family | a per-slug declared mapping bridges the card to the vendor, and only for that slug |
| A mapping leaks across families | a per-slug declared mapping bridges the card to the vendor, and only for that slug |
| The message id stops being required for a delete | a destructive action names its exact object, and a card-only field never blocks it |
| The display form becomes the binding string | the preview carries the binding string and the display form, and only one of them binds |
| The question says the binding string | the preview carries the binding string and the display form... ; every destructive rule and its pinned shape agree on the effect and the question |
| The gate compares against the display form | the preview carries the binding string and the display form, and only one of them binds |
| The preview carries the raw payload instead of the prepared one | the preview carries the binding string and the display form, and only one of them binds |

Run the suite:

```bash
deno test --node-modules-dir=auto --allow-env --allow-net --allow-read \
  supabase/functions/_shared/integration_policy_test.ts
```

## Someone else's accounts and deposited keys

Everything above is about his accounts. A key handed over by someone else is not his account, and
none of the lines above decide it. Three rules, and they are the ones the code and the peer channel
already follow:

- A peer's Instinct may hand us API keys for services it administers. We hold those keys as data. We
  use them for the work he asked for, and a key is never permission to act on that person's account.
- We change nothing on someone else's account and we never present their account as ours. Anything of
  that kind goes back to their Instinct to decide and to do, under their own user's authority.
- Their keys are theirs to revoke at any time, with no conversation. When a key stops working the
  work stops and says so; nothing retries around it.

The hand-back rule for credentials is about his own credentials: an agent never types his password
and never opens a session as him. That rule does not turn a peer's deposited key into his credential,
and it does not make us a party to that peer's account.

## Changing the policy

1. Add or edit one rule in `INTEGRATION_ACTIONS`. Every rule carries `why`; a rule without a reason
   is a guess.
2. A hand-back rule must carry `handback` (the exact steps) and must not declare a `tool`.
3. If the line is our default rather than his ruling, mark `ourDefault: true` and write the
   `openQuestion`. Do not present a default as his decision.
4. A new destructive tool family goes in `DESTRUCTIVE_TOOL_FAMILIES` in the same commit that makes it
   reachable.
5. Run the suite. `every rule carries what its tier requires` catches a half-written rule.
