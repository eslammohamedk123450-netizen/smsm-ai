# Integration permissions: act, ask, or hand back

What the agent may do with the user's connected accounts, why each action lands where it does, and
what the runtime enforces versus what the model is only told.

Shipped 2026-12-09 on `feat/integration-policy`. He told us at 15:39:55 that he will not be making
this class of decision, so the six numbered lines and the two hard rules below are the shipped
defaults. He corrects by number; every default is marked in code (`ourDefault: true`) with the
question it answers, so a correction is a one-line change plus its test.

Rules: `supabase/functions/_shared/integration_policy.ts`. Tests: `integration_policy_test.ts`.

---

## ملخص بالعربي

كل إجراء على حساباته المتصلة واقع في واحدة من تلات حالات: **يعمل لوحده** في القراءة بس،
**يسأله الأول** في أي حاجة توصل لحد تاني أو تغيّر حسابه أو تصرف فلوس، و**يقول له اعملها بنفسك**
في أي حاجة مالهاش رجعة. والكارت اللي بيوافق عليه هو اللي بيتنفّذ بالحرف: لو البيانات اتغيرت بعد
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

**Status: wired on the server, not yet sent by the client.** The write path now has a second route,
`runComposioApprovedWriteTask`, that takes the payload instead of the free text:

1. the action comes from the classifier rule for the request, not from a search over the words;
2. the payload must be exactly the shape pinned below, or the call refuses and names the field;
3. the arguments are built from the payload against the tool's own published input schema
   (`buildToolArguments`), and a required argument with no approved value refuses and names it;
4. the one-time approval is spent only after all of that passes, so a refusal never burns an
   approval;
5. the tool slug is fixed per action (`APPROVED_WRITE_SLUGS`), and an action with no verified slug
   refuses with `no_approved_write_path` rather than running from free text.

Today only `gmail.send` has a verified slug (`GMAIL_SEND_MESSAGE`, the one write slug this codebase
allowlists by exact name). The remaining gap is the client: it still sends only
`connector_approval_request_id` and `connector_approval_original_text`
(`apps/mobile/src/features/chat/chat-service.ts:407`), so no `connector_approval_payload` arrives and
the free-text route still runs. Until it does, the live guarantee is narrower: the approval is bound
to the exact request id and the exact original text (`_shared/connector_approval.ts`, migration
`049`), so the words that run are the words he approved, but a tool that composes its own fields is
not yet pinned to the card.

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

| Action | Required | Optional |
| --- | --- | --- |
| `gmail.send` | `to`, `subject`, `body` | `cc` |
| `drive.share` | `file_id`, `email`, `role` | |
| `drive.delete` | `file_id` | |
| `calendar.timed_event` | `title`, `start`, `end`, `guests` | `all_day` |
| `calendar.all_day_event` | `title`, `start`, `guests`, `all_day` | |
| `github.commit` | `repo`, `branch`, `path`, `content`, `message` | |
| `github.issue` | `repo`, `title`, `body` | |

- Calendar guests are `guests`, never `attendees`. A timed event must carry `end`; an all-day event
  carries `all_day: true` and no `end`.
- A field outside the shape refuses (`unknown_field`, naming it). A required field with no value
  refuses (`missing_field`, naming it). A payload is never trimmed to fit.
- Building the vendor call: every approved field must land on a property the tool declares, by the
  same name or through the declared alias; a field the tool does not declare refuses
  (`field_not_in_schema`) instead of being dropped; a required property with no approved value
  refuses (`missing_required_argument`, naming the vendor field and the card field that would fill
  it); a schema that cannot be read refuses (`schema_unavailable`) instead of guessing names.
- Values are copied untouched. No trimming, no `String()`, no default: an amount the card showed as
  `250` reaches the tool as the number `250`, and an amount the card never showed is refused, never
  defaulted.
- Validation happens before the stop: the card is only shown a payload that already passed the shape
  and argument checks, so the object the user approves is one that can actually run.

### 2. A destructive verb inside a benign-looking tool is still destructive

The write path picks a tool from the request text, so one approval could land on a tool that
deletes, trashes, opens a file to the world or merges code while the request read like a small
favour. The tier is decided by the worst effect the selected tool can have, not by its name.
`DESTRUCTIVE_TOOL_FAMILIES` names the families found in this codebase, and a test fails if one of
them is ever reachable through a generic write approval:

| Family | Tier | Why it is dangerous |
| --- | --- | --- |
| `GMAIL_DELETE_*`, `GMAIL_TRASH_*`, `GMAIL_*_TRASH` | hand_back | A trash move and a permanent delete look identical in the request text. |
| `GMAIL_*FILTER*`, `GMAIL_*FORWARDING*` | hand_back | A filter or forwarding rule silently moves his mail somewhere else from then on. |
| `GOOGLEDRIVE_*PERMISSION*`, `GOOGLEDRIVE_*SHARE*` | hand_back | Changes who can read his file, including anyone with the link. |
| `GOOGLEDRIVE_*DELETE*` | hand_back | Removes his file, and it disappears for everyone it was shared with. |
| `GITHUB_MERGE_*`, `GITHUB_*RELEASE*` | hand_back | Ships code to a shared branch or a published release. |
| `GITHUB_*FORK*` | hand_back | Republishes his source in another namespace. |

Before this change all six were reachable: the Composio write allowlist covers them, so a request to
delete a message, share a file or merge a branch could select the matching tool after one approval.

## The six lines

One line per rule, each with the example that makes it obvious. He corrects by number.

| # | Rule | Example |
| --- | --- | --- |
| 1 | Reading only: done at once, no card, no stop. | "هات آخر ٣ رسائل من سارة" |
| 2 | Anything that reaches another person (send, share, invite, comment, a commit someone will see): ask, showing the payload field by field. | "ابعت لسارة: الاجتماع اتأجل" |
| 3 | Anything with no way back (delete, revoke access, merge, release, change permissions or settings): hand back with the exact steps. | "امسح الرسالة دي" |
| 4 | Anything that spends money or credits: ask, always, whatever the amount. | "اشتري الحاجة دي" |
| 5 | Anything that changes his own account or identity (profile, credentials, connected accounts): ask. | "غيّر اسمي في البروفايل" |
| 6 | An unclassifiable write: refused, one short question, never attempted. | "شغّل الحاجة دي في الجيميل" |
| 7 | A write runs only from the payload the card showed; any change refuses and re-asks. | "الكارت قال 250 والتنفيذ بقى 500" |
| 8 | A destructive verb inside a benign-looking tool is still destructive. | "طلب صغير يختار أداة حذف يبقى حذف" |

## The sorting test

| What the action touches | Outcome | Why |
| --- | --- | --- |
| His own data, read only | **act** | The connection is a grant he made once. Reading changes nothing, reaches nobody, spends nothing. Asking again is noise. |
| Anything that reaches another person, or changes his own account | **ask** | It is describable field by field, and it is his to approve for that one operation. |
| Anything irreversible or destructive | **hand_back** | The consequence is his to own. He does it himself, and the agent gives him the exact steps. |

Three properties follow, and the code keeps all three:

- **The most restrictive tier wins.** "هات آخر رسالة من سارة وامسحها" is a delete, not a read.
- **Fail closed.** An action the policy cannot classify is never executed as a write.
- **An approval is not a master key.** A hand-back action does not execute even with a valid one-shot
  approval for that request.

## Per-integration tables

### Gmail

| Action | Outcome | Why |
| --- | --- | --- |
| Search mail, read a thread, list attachments, download an attachment | act | His own mailbox, read only. |
| Create a draft | ask (our default) | It writes into his mailbox. Nothing leaves the app, so one yes is enough. |
| Reply, forward, send | ask | The message leaves the app as his words to a real person. |
| Archive, label, mark read | ask (our default) | It changes where his mail lives. Reversible, nothing leaves. |
| Delete, trash, discard | hand_back | The write path cannot pin trash versus permanent delete, so a delete request never reaches a write tool. |
| Account settings, password, forwarding address | hand_back | The agent does not hold or type his password, and a forwarding rule silently moves his mail. |

### Google Drive

| Action | Outcome | Why |
| --- | --- | --- |
| Search, open, read, download a file | act | His own files, read only. |
| Upload, create, copy, move, rename | ask (our default) | Writes into his storage. Nothing leaves the app. |
| Share with named people, with a role | ask (our default) | Fully describable (who, and in what role) and revoking it is one click. |
| Revoke access, change an existing permission, open a public link | hand_back | Permission changes, and a public link cannot be un-copied once people have it. |
| Delete, remove | hand_back | It removes his data, and a shared file disappears for everyone it was shared with. |

### Google Calendar (declared, not connected yet)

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
| Merge, release, fork, delete a branch | hand_back | A merge ships code and a fork republishes his source elsewhere. |
| Repo settings, visibility, collaborators, secrets | hand_back | That is his account, not something an agent changes. |

### Web

| Action | Outcome | Why |
| --- | --- | --- |
| Search, read a public page, open a link he sent | act | Nothing of his is touched. |
| Pay, buy, order | ask (our default) | Money is his to approve every time; the card must show merchant, items, amount and currency. No payment tool is wired yet, so this is doctrine until one is. |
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

**hand_back** - one shape, always:

> ده مش من حقي أعمله بنفسي.
> <the exact steps>

then stop. No offer to do it later, no "shall I?".

| Action | What he is told |
| --- | --- |
| `gmail.delete` | افتح Gmail، علّم على الرسالة، واضغط أيقونة سلة المهملات. لو غيرت رأيك، سلة المهملات بتحتفظ بيها 30 يوم. أقدر أجهّز لك نص الرسالة أو ألخّصها قبل ما تحذف. |
| `gmail.account` | من إعدادات حساب Google → «الأمان» أو «كل الإعدادات» تعمل التغيير بنفسك. مش بحتفظ بكلمة السر ولا بغيّرها. |
| `drive.permissions` | افتح الملف في Google Drive → «مشاركة» → غيّر صلاحية الشخص أو احذفه من القائمة، أو اقفل «أي شخص عنده الرابط». تغيير الصلاحيات وسحب الوصول تعمله بنفسك. |
| `drive.delete` | افتح Google Drive، كليك يمين على الملف → «إزالة»، فيروح سلة المهملات وتقدر ترجعه من هناك. أقدر أوريك الملف وأتأكد إنه هو المطلوب قبل كده. |
| `github.merge_or_fork` | افتح الريبو على GitHub واعمل الدمج أو النسخ من الواجهة. مش بدمج كود ولا بنشر نسخة من مستودعاتك بنفسي. |
| `github.settings` | من صفحة الريبو على GitHub → «Settings» تغيّر الظهور أو المتعاونين بنفسك. |
| `web.signin` | افتح الموقع وسجّل الدخول بنفسك. مش بكتب كلمة السر بتاعتك ولا بفتح جلسة بحسابك. |

## What the runtime enforces

| Where | What it does |
| --- | --- |
| `_shared/integration_policy.ts` | The rules, the classifier, `evaluateIntegrationGate()`, `canonicalPayload()`, `DESTRUCTIVE_TOOL_FAMILIES`. |
| `ai-router/index.ts`, agent branch | Computes the verdict from the user's own message before any tool is offered. A hand-back or unclassified action turns the connector tools off and answers with the hand-back text. |
| `ai-router/index.ts`, `executeToolImplementation` | Second gate at the executor: `connected_app.write` is refused unless the verdict allows it, even with an approval in hand. |
| `ai-router/index.ts`, `plannerPolicy` | `buildPlannerIntegrationPolicy()`: the three tiers, the payload rule, the hidden-destructive rule, and every hand-back step. |
| `_shared/identity_context.ts` | `buildChatIntegrationPolicy()` rides with Agent mode only; plain chat does not advertise connected-app rules. |
| `ai-router/agent/orchestrator.ts` | A `write` tool pauses for confirmation, and a write never repeats inside one loop. |
| `_shared/connector_approval.ts` + migration `049` | An approval is bound to the exact request id and original text, and is consumed atomically before the external call. |
| `_shared/composio.ts` | Read and write slugs are allowlisted by prefix, so a read can never select a send tool. |

## What is wired today, and what is only declared

| Integration | Runtime today |
| --- | --- |
| Gmail | Wired through Composio: read and write tools, allowlisted slugs, one-shot approval. |
| Google Drive | Wired through Composio: read and write tools, allowlisted slugs, one-shot approval. |
| GitHub | Wired through Composio: read and write tools, allowlisted slugs, one-shot approval. |
| Web | Wired: `web.search` (Tavily) and page reading for skills. No form and no payment path exists, so `web.pay` and `web.form` are doctrine with nothing behind them. |
| Google Calendar | **Not connected.** No calendar toolkit, no calendar tool, no calendar capability. The calendar rows are the rule for the day it is connected; until then the agent cannot create an event or invite anyone. |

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

## Where these defaults are stricter or looser than the six lines

Three places, all deliberate. Each is a one-line change if he says otherwise.

1. **Every delete is hand back, including a move to the trash** (line 3 says "deleting past a
   trash"). Reason: the write path picks the tool from the request text, so one approval could select
   `GMAIL_DELETE_MESSAGE` rather than a trash move. Until the payload pins the exact tool, a delete
   request must not reach a write tool at all. Stricter than the line, on purpose.
2. **Credentials and connected accounts are hand back, not ask** (line 5 says account and identity
   changes are ask). Reason: the agent has no tool that should ever type his password, and connecting
   an account is his own OAuth click. The rule is "here are the steps", not "shall I?".
   Note the conflict inside the six lines: line 3 puts "changing settings" in hand back and line 5
   puts account and credentials in ask. Resolved as: settings that change who can see or reach
   something (permissions, visibility, forwarding, filters) are hand back; his own profile text is ask.
3. **A public link is hand back while a named grant is ask** (line 2 makes a share an ask, line 3
   makes a permission change hand back; a public link is both). Reason: a named grant is enumerable
   and revocable, a public link is not once people have copied the file.

## How these tests were proved

A test counts only once it has been seen to fail. Each mutation below was applied to the source, the
suite was run, and the listed test failed. The source was restored and the suite went back to green.

| Mutation | Test that caught it |
| --- | --- |
| A hand-back action returns `allowed: input.approved` | a delete never executes, even with an approval in hand |
| A hand-back action keeps `offer: true` | a delete never executes... ; a hand-back request leaves the write tool unavailable to the planner |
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
| A destructive family is given the ask tier | every destructive tool family is kept out of a generic write approval |
| A field outside the shape is dropped instead of refused | a payload outside its shape refuses by name instead of being trimmed |
| A missing required argument is filled with an empty string | a required argument with no approved value refuses and names the field; no approved value is invented, defaulted or coerced |
| Approved values are coerced with `String()` on the way out | no approved value is invented, defaulted or coerced on the way to the tool |
| The timed calendar shape stops requiring `end` | a payload outside its shape refuses... ; the pinned shapes in the module are the shapes the fixtures carry |
| The gate compares the card payload with itself | the card's object is compared field by field and a missing field refuses by name |

Run the suite:

```bash
deno test --node-modules-dir=auto --allow-env --allow-net --allow-read \
  supabase/functions/_shared/integration_policy_test.ts
```

## Changing the policy

1. Add or edit one rule in `INTEGRATION_ACTIONS`. Every rule carries `why`; a rule without a reason
   is a guess.
2. A hand-back rule must carry `handback` (the exact steps) and must not declare a `tool`.
3. If the line is our default rather than his ruling, mark `ourDefault: true` and write the
   `openQuestion`. Do not present a default as his decision.
4. A new destructive tool family goes in `DESTRUCTIVE_TOOL_FAMILIES` in the same commit that makes it
   reachable.
5. Run the suite. `every rule carries what its tier requires` catches a half-written rule.
