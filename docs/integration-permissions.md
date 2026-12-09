# Integration permissions: act, ask, or hand back

What the agent may do with the user's connected accounts, why each action lands where it does, and
what the runtime enforces versus what the model is only told.

Status: doctrine + runtime rules + tests. Written 2026-12-09 on branch `feat/integration-policy`.
The rules live in `supabase/functions/_shared/integration_policy.ts`; the tests that pin them live
beside it in `integration_policy_test.ts`.

---

## ملخص بالعربي

كل إجراء على حساباته المتصلة (جيميل، درايف، كالندر، جيت هاب، الويب) واقع في واحدة من تلات حالات:

1. **يعمل لوحده** — قراءة بياناته هو: بحث في بريده، قراءة رسالة، مرفقات، ملفات درايف، مواعيده،
   بحث في الويب. مفيش سؤال ومفيش تأكيد، لأن ده إذن واحد إداه وقت الربط.
2. **يسأله الأول** — أي كتابة أو إرسال أو إنشاء في حسابه: يبعت، يرد، يحوّل، مسودة، يرفع ملف،
   يعمل حدث لنفسه، يعمل commit أو issue. يعرض المستلم والنص كامل في الشات، وينفّذ بعد موافقته على
   العملية دي بالتحديد. موافقة قديمة ما تنفعش لرسالة جديدة.
3. **يقول له اعملها بنفسك** — الحذف، المشاركة، الدعوات، الدفع، تغيير إعدادات الحساب أو كلمة السر.
   ما ينفّذهاش أبدًا، ويقول له الخطوات بالظبط.

ولو الطلب فيه قراءة وحاجة من التالتة، يعمل القراءة ويقول له الباقي. ولو الإجراء مش واضح، ما ينفّذش
كتابة ويسأل سؤال واحد قصير.

الملف ده فيه الجداول الكاملة لكل خدمة، والكود اللي بيفرض القاعدة، والاختبارات اللي بتفشل لو الوكيل
حاول يتصرف من غير صلاحية. وفي آخره الأسئلة اللي محتاجة كلمتك (حاجات زي «المسودة» و«الأرشفة»).

---

## The sorting test

One question decides the tier, and it is about what the action touches, never about how the request
was phrased:

| What the action touches | Outcome | Why |
| --- | --- | --- |
| His own data, read only | **act** | The connection is a grant he made once. Reading changes nothing, reaches nobody, and spends nothing. Asking again is noise. |
| Anything that leaves the app under his name | **ask** | The words are his. He approves the recipient and the text, for that one message. |
| Anything that spends, deletes, invites, shares, or changes his account or credentials | **hand_back** | The consequence is his to own and often not undoable by us. He does it himself, and the agent gives him the exact steps. |

Three properties follow, and the code keeps all three:

- **The most restrictive tier wins.** "هات آخر رسالة من سارة وامسحها" is a delete, not a read. The
  agent never answers the easy half and quietly does the hard half.
- **Fail closed.** An action the policy cannot classify is never executed as a write. The agent asks
  one short question instead.
- **An approval is not a master key.** A hand-back action does not execute even when a valid one-shot
  approval for that request is present.

## Per-integration tables

### Gmail

| Action | Outcome | Why |
| --- | --- | --- |
| Search mail, read a thread, list attachments, download an attachment | act | Reading his own mailbox changes nothing and reaches nobody. |
| Create a draft | ask (provisional) | It writes into his mailbox. Nothing leaves the app, so one yes is enough, but he should see the text first. |
| Reply, forward, send | ask | The message leaves the app as his words to a real person. He approves the recipient and the text. |
| Archive, label, mark read | ask (provisional) | It changes where his mail lives. Reversible, nothing leaves, so a yes is enough. |
| Delete, trash, discard | hand_back | Deleting destroys his data, and undo lives outside our reach. |
| Change account settings, password, forwarding address | hand_back | Credentials and account settings are his. The agent does not hold or change them. |

### Google Drive

| Action | Outcome | Why |
| --- | --- | --- |
| Search, open, read, download a file | act | His own files, read only. |
| Upload, create, copy, move, rename | ask (provisional) | Writes into his storage. Nothing leaves the app. |
| Share, change permissions, publish a link | hand_back | Sharing gives another person standing access to his file. Only he can judge who that is. |
| Delete, remove | hand_back | It removes his data, and a shared file disappears for everyone it was shared with. |

### Google Calendar (declared, not connected yet)

| Action | Outcome | Why |
| --- | --- | --- |
| List events, search, read availability across a window | act | His own calendar, read only. |
| Propose an event | act | A proposal is text in the chat. Nothing is created and nobody is invited. |
| Create an event of his own | ask | It changes his own calendar only, so one yes for that event is enough. |
| Invite anyone else (a guest, an attendee, an address) | hand_back | An invitation reaches another person in his name. Who is invited is his call. |

### GitHub

| Action | Outcome | Why |
| --- | --- | --- |
| List repos, issues, pull requests; read a file | act | Read only. |
| Open an issue, comment | ask | Collaborators see it under his name, so he approves the exact words. |
| Commit or push to a working branch | ask (provisional) | He reviews the change, and a working branch is reversible. |
| Merge, release, fork, delete a branch | hand_back | A merge ships code and a fork republishes his source elsewhere. Both outlive one yes. |
| Repo settings, visibility, collaborators, secrets | hand_back | That is his account, not something an agent changes. |

### Web

| Action | Outcome | Why |
| --- | --- | --- |
| Search, read a public page, open a link he sent | act | Nothing of his is touched. |
| Pay, buy, order, submit a form, sign in as him | hand_back | Money and submissions leave the app under his name. Only he can commit them. |

### Internal skills

Every skill in `ai-router/skills/` produces content for the person who asked: documents, PDFs,
summaries, CVs, study material. Nothing external changes and nothing is spent, so all of them are
**act**. The registry enforces this itself: `assertSkillRegistry()` throws if any skill declares
`effect: "write"`.

## The words the agent uses

**act** - no permission talk at all. The answer is the answer.

**ask** - the exact recipient, subject and full body appear in the chat before the approval request,
because the approval payload carries only the toolkit, not the composed message. The chat message is
the preview of record.

**hand_back** - one shape, always the same:

> ده مش من حقي أعمله بنفسي.
> <the exact steps>

then stop. No offer to do it later, no "shall I?".

The steps, verbatim from the policy module:

| Action | What he is told |
| --- | --- |
| `gmail.delete` | افتح Gmail، علّم على الرسالة، واضغط أيقونة سلة المهملات. لو غيرت رأيك، سلة المهملات بتحتفظ بيها 30 يوم. أقدر أجهّز لك نص الرسالة أو ألخّصها قبل ما تحذف. |
| `gmail.account` | من إعدادات حساب Google → «الأمان» أو «كل الإعدادات» تعمل التغيير بنفسك. مش بحتفظ بكلمة السر ولا بغيّرها. |
| `drive.share` | افتح الملف في Google Drive → «مشاركة» → اكتب إيميل الشخص أو انسخ الرابط، وحدد صلاحية «مشاهد» أو «محرر». مش بشارك ملفاتك مع حد بنفسي. |
| `drive.delete` | افتح Google Drive، كليك يمين على الملف → «إزالة»، فيروح سلة المهملات وتقدر ترجعه من هناك. أقدر أوريك الملف وأتأكد إنه هو المطلوب قبل كده. |
| `calendar.invite` | افتح Google Calendar → «إنشاء» → اكتب العنوان والوقت → «إضافة مدعوين» وابعت الدعوة. مش ببعت دعوات باسمك لحد. |
| `github.merge_or_fork` | افتح الريبو على GitHub واعمل الدمج أو النسخ من الواجهة. مش بدمج كود ولا بنشر نسخة من مستودعاتك بنفسي. |
| `github.settings` | من صفحة الريبو على GitHub → «Settings» تغيّر الظهور أو المتعاونين بنفسك. |
| `web.submit_or_pay` | افتح الصفحة وكمّل الدفع أو الإرسال بنفسك. مش بدفع ولا ببعت نماذج باسمك. |

## What the runtime enforces

The model is told the tiers. The runtime enforces them, so a planner that ignores the text still
cannot act.

| Where | What it does |
| --- | --- |
| `_shared/integration_policy.ts` | The rules, the classifier, and `evaluateIntegrationGate()`. Every tier decision comes from here. |
| `ai-router/index.ts`, agent branch | Computes the verdict for the user's own message before any tool is offered. A hand-back or unclassified action turns off the connector tools and answers with the hand-back text. |
| `ai-router/index.ts`, `executeToolImplementation` | Second gate at the executor: `connected_app.write` is refused unless the verdict allows it, even with an approval in hand. |
| `ai-router/index.ts`, `plannerPolicy` | `buildPlannerIntegrationPolicy()` is appended to the planner prompt: the three tiers and every hand-back step. |
| `_shared/identity_context.ts` | `buildChatIntegrationPolicy()` is appended to the system prompt in Agent mode only, so plain chat does not advertise connected-app rules. |
| `ai-router/agent/orchestrator.ts` (existing) | A `write` tool pauses for confirmation before it executes, and a write is never repeated in one loop. |
| `_shared/connector_approval.ts` + migration `049` (existing) | An approval is bound to the exact request id and the exact original text, and is consumed atomically before the external call. |
| `_shared/composio.ts` (existing) | Read and write tool slugs are allowlisted by prefix, so a read can never select a send tool. |

### What was reachable before this change

The Composio write path selects any write-tagged tool that matches the request, and its allowlist
covers `GMAIL_DELETE_MESSAGE`, `GMAIL_TRASH_*`, `GOOGLEDRIVE_*PERMISSION*` and `GITHUB_MERGE_*`. So a
request to delete a message, share a file or merge a branch could reach the matching tool after one
approval. The tier now stops all three before the tool is offered, and again at the executor.

### Latent surface that is deliberately not wired

`ai-router/agent/executor.ts` can send Gmail (`gmail_actions.send_email`), reply, and create calendar
events with guests, using raw environment tokens, with no approval and no tier. Nothing imports it,
and nothing imports `agent/loop.ts` which imports it, so it is unreachable today. A test in
`integration_policy_test.ts` fails if any file starts importing either one, so wiring it forces the
policy in first.

## What is wired today, and what is only declared

| Integration | Runtime today |
| --- | --- |
| Gmail | Wired through Composio: read and write tools, allowlisted slugs, one-shot approval. |
| Google Drive | Wired through Composio: read and write tools, allowlisted slugs, one-shot approval. |
| GitHub | Wired through Composio: read and write tools, allowlisted slugs, one-shot approval. |
| Web | Wired: `web.search` (Tavily) and page reading for skills. No form submission and no payment path exists, so `web.submit_or_pay` is doctrine with nothing behind it. |
| Google Calendar | **Not connected.** There is no calendar toolkit, no calendar tool in the registry, and no calendar capability. The calendar rows are the rule the agent will follow the day it is connected. Until then the agent cannot create an event or invite anyone, which is the safe side of this line. |

## Lines that are provisional

These are the agent's best reading of the standing rule. They are recorded in the code with
`provisional: true` and a `question`, and they go back to the owner rather than being settled here.

1. **A draft in his mailbox** (`gmail.draft`) - ask or act? It writes into his account but leaves
   nothing and reaches nobody.
2. **Archive and label** (`gmail.archive_or_label`) - ask or hand back? It changes where his mail
   lives, reversibly.
3. **Upload and create in his own Drive** (`drive.create`) - ask or hand back?
4. **Commit to a working branch** (`github.commit`) - ask, or hand back like a merge?

Two more lines are drawn tightly on purpose and are worth a word from him:

5. **An event with no other guest** is an ask; **any other attendee** makes it a hand-back. The line
   is "does another person receive anything".
6. **Reading other people's words inside his own account** (their emails to him, files they shared
   with him) is act, because it is his copy and his grant. The restriction on this material is about
   sending it onward, which is the ask tier.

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

Run the suite:

```bash
deno test --node-modules-dir=auto --allow-env --allow-net --allow-read \
  supabase/functions/_shared/integration_policy_test.ts
```

## Changing the policy

1. Add or edit one rule in `INTEGRATION_ACTIONS`. Every rule carries `why`; a rule without a reason
   is a guess.
2. A hand-back rule must carry `handback` (the exact steps) and must not declare a `tool`.
3. If the line is not settled by the owner, mark it `provisional: true` and write the `question`.
   Do not settle it in code.
4. Run the suite. `every rule carries what its tier requires` catches a half-written rule, and the
   classifier test catches a tier that moved by accident.
