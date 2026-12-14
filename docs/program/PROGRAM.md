# PROGRAM — the one file: everything he asked for, item by item

Owner: سمسم. Program office: the task agent that owns this file.
Opened: 14 Dec 2026, 04:20 EET. Last state change: see the log at the bottom.
Repo: `eslammohamedk123450-netizen/smsm-ai`, branch `release/v1`.

He asked for one file that holds everything, worked item by item, with agents, reviewers and a
coordinator, and a review table that keeps checking. This is that file. It is the only place a work
item's state lives. If a lane says something is done and this file does not say VERIFIED with an
evidence line, it is not done.

His complaint that created this file, in his words:

> «دايما فكري كل شوية بتقولي لي بعمل اختبار وبتعمل اختبارات كتير وفي الآخر باجي اكلمها الاقي
> الاختبار اللي تقولي عملتيه فشل اصلا… فانا عايزك تصححي تصححي مش تبوظي ومش تعيدي في نفس الغلط»

> «تعملي ملف في الريبو ملف كامل فيه كل حاجة وتخلصيه واحدة واحدة… ونمشي 20 واحد يشتغلوا مثلا
> ووراهم مراجعين ومنسقين… بس ونظبط الدنيا لحد ما اصحى»

## 0. The rule that governs every line in this file

1. **Done means exercised, not described.** A state other than OPEN needs an evidence line: what was
   run, what came back, when, by whom. Format:
   `EVIDENCE <id> · <command or action> → <what came back> · <UTC+2 time> · <agent>`
2. **The builder never signs off.** Every item has a lane and a separate reviewer. The reviewer
   checks the live thing, never the lane's description of it.
3. **A claim without evidence is CLAIMED, not VERIFIED.** CLAIMED items are treated as not working
   for anything a person will touch.
4. **Every VERIFIED item is re-checked on the sweep.** If the probe fails, the item moves to
   REGRESSED with the failing output, and it stays there until a fresh evidence line replaces it.
5. **No item is closed from a test the lane wrote to prove itself.** The probe in this file is the
   program office's own, and it runs against the live surface.
6. **What cannot be verified is written here, not messaged.** The "not verifiable tonight" section is
   part of the deliverable.

States: `OPEN` · `CLAIMED` (someone says it works, no evidence) · `SHIPPED` (built, deployed and exercised
by us — carries a proof level, see section 4) · `VERIFIED` (the program office's own probe passed, with
an evidence line) · `REGRESSED` (was VERIFIED, probe now fails) · `BLOCKED-OWNER` (needs something only
he can give: an account, a budget, a decision).

**Two standing rules for every lane, from main, 14 Dec 04:10:**

7. **Only `Supabase personal access token (instinct auth config)` can read the Solina project.** The
   other two Supabase entries in the vault return `Missing required permission(s): projects_read`. A
   lane that checks a deployment with the wrong one gets a 403, and a 403 is not "the function is
   unavailable" — it is "use the other token". Reporting the second as the first is the same false
   report he is angry about.
8. **Nothing is built on top of a blocked item.** No lane invents a desktop build, a posting path or
   an ad account that does not exist. If the thing needs his account, his machine or a scope he has
   not granted, the item stays BLOCKED-OWNER here and the lane works on something it can finish.

## 1. Where things actually stand — measured tonight, not remembered

Measured by the program office between 04:06 and 04:20 EET on 14 Dec 2026.

| Surface | What was measured | Result |
|---|---|---|
| Live site `solina.suly.cloud` | 15 pages fetched | all 200; `/vault/` is a 991-byte forwarder by design, every other page 16 KB–528 KB |
| `/connect/` download buttons | `download/solina-setup.bat` and `.sh` | 200, 3,752 B and 3,559 B, correct content types |
| Node runtime both installers fetch | `node-v26.15.0-{win-x64.zip, darwin-arm64.tar.gz, linux-x64.tar.gz}` | all 200 |
| Bridge files the Windows installer fetches | `release/v1/bridge/solina-bridge.mjs`, `lib/exec.mjs`, `policy.json` from raw.githubusercontent | all 200; `bridge/lib/` holds exactly `exec.mjs` and the bridge imports only that file, so the install is complete |
| The bridge itself | `node bridge/solina-bridge.mjs` on Linux, Node 22 | started, reached the live relay, got a real pairing code `EKUP-56G6` and `https://solina.suly.cloud/connect?code=EKUP-56G6`. Pairing not completed — that needs his signed-in click |
| Repo | default branch, head at the time of measuring | `release/v1`, `e9da95a` when measured; this file's own commits follow on top |
| Desktop app | grep for electron / tauri / desktop packaging | none in the repo. The "desktop app" does not exist yet; what exists is the bridge plus two shell installers |
| Social accounts | his Instinct vault, 17 entries | no YouTube, TikTok, Meta or Instagram credential of any kind. Real posting cannot happen until he connects them |
| Company code | `supabase/functions/company`, `_shared/company/*`, migrations `20261214011000`, `20261214050000` | code and tests exist in the repo; the doc `docs/architecture/virtual-company.md` still says "nothing deployed, no migration applied", which is stale against those migrations |
| Deployed functions, project `Solina` (`razvryvazmqvvqkzetuo`) | read through the Supabase management API at 06:05 | project ACTIVE_HEALTHY; 24 functions, every one ACTIVE. `ai-router` **v332**, `telegram-webhook` **v62**, `skills-catalog` **v24**, `company` **v19**, `agent-task-scheduler` **v29**, `sentry-selftest` **v1** (deployed, never run). Earlier in the night: ai-router v324, telegram-webhook v59, company v18 |
| The publish pipeline on `release/v1` | the Actions API, runs and job logs, at 07:41 | `ba7761a` **success** at 02:39Z — that is why `/corner/` and `/learn/` are live. Everything since is **failure**, for two different reasons in sequence. **First** (up to `a8dbf1d`, 03:40Z) a stale test: "Test SULY identity and Agent mode guidance" failed five assertions in `supabase/functions/_shared/identity_context.test.mjs` that expected text the prompt no longer carries («زر «وكيل»», «إسلام محمد»). That is fixed — "Verify Edge Function deployment artifacts" is green on `998a719` and `691cf1b`. **Now** the deploy job fails at the step "Release marker" with `::error title=Publish blocked:: Publishing is blocked. The newest commit on release/v1 is not a release marker: it changes supabase/functions/telegram-webhook/handler.ts.` That is the gate working as designed (deploy-lanes.md), not a broken build: code lands, and nothing publishes until a marker commit follows it |
| The Telegram door | `getMe` and `getWebhookInfo` on the live bot | `@solinassistantbot` (id 9043692445) answers; webhook set to `telegram-webhook`; 0 pending updates; no last error |
| The skills catalog | `skills-catalog` function, called directly | 30 families, 179 skills listed, **104 available**. Seven families are listed with nothing available: research (1), github (25), cloudflare (3), supabase (2), gmail (22), calendar (11), drive (8) — 75 skills a person can see and cannot use until the connector is connected |
| The site's security posture | response headers, HTTP redirect, an unauthenticated POST to each function | HTTP→HTTPS 301 good; `company` and `ai-router` refuse with 401 unauthenticated; `skills-catalog` answers an anonymous POST with the whole catalog; **no HSTS, CSP, X-Frame-Options or Referrer-Policy on the site**, and functions send `access-control-allow-origin: *`. No JWT-shaped string is embedded in any served page |
| Supabase tokens in the vault | each of the three tried against the management API | two (`Supabase personal access token`, `Supabase edge functions token`) are refused with `Missing required permission(s): projects_read`; only `Supabase personal access token (instinct auth config)` reads the project. Lanes that need to inspect deployments must use that one, or a scope gets added |
| The GitHub token's reach | a push that touched a file under `.github/workflows/` | refused: `refusing to allow a Personal Access Token to create or update workflow … without 'workflow' scope`. Code and docs push fine; CI changes are his to make |

### The seven empty families: why each one is empty

Two sources disagree, and that disagreement is itself the finding. The catalog's own reason fields say
"not connected" for five of the seven. The connections page, read in his own session at 04:13, says
gmail is **connected**, github is **connected**, drive is **connected but broken**, calendar is **not
connected**, supabase is **not connected**. So the catalog is giving false negatives for at least two
connected services, and a family must never be reported from the catalog alone again.

| Family | Usable | Catalog says | Connections page says | What it actually is |
|---|---|---|---|---|
| gmail | 0 of 22 | «محتاجة حساب مربوط» | **connected** | a false negative to investigate — not blocked on him |
| github | 0 of 25 | «محتاجة حساب مربوط» | **connected**, and the skills lane ran a real list-repos and get-file-content at 04:12 | a false negative of the same class |
| drive | 0 of 8 | «محتاجة حساب مربوط» | **connected, but not working** («مربوط، بس مش قادر يشتغل») | a real defect behind a working connection |
| calendar | 0 of 11 | «محتاجة حساب مربوط» | **not connected** — Google asked for identity verification on his device; the integrations lane retries on the saving browser at 04:45 | blocked on his tap |
| supabase | 0 of 2 | «محتاجة حساب مربوط» | **not connected** | blocked on his tap |
| research | 0 of 1 | `ported_needs_key`, «محتاجة مفتاح بحث» | — | a missing key |
| cloudflare | 0 of 3 | «تحتاج نقل جزء من ستوديو إلى هذه المنصة» | — | the runner is not ported — the only real build gap |

gmail + calendar + drive are 41 skills behind one Google connection, and gmail is already through it.
The catalog counting a connected account as zero is the same class of error he is angry about, one
layer down: a number that says "nothing works" about something that does.

What this table already tells us: the download-and-run path for the computer is real and works on
Linux tonight; the double-click desktop app does not exist; the social side has no accounts behind
it; the company code is ahead of the document that describes it; and everything that matters is
deployed and running — the gap is behaviour that nobody has exercised, not missing code.

## 2. The five things he asked for, as work items

His list, from the 04:05 note: an agent ready for users that learns and receives skills; its own
desktop app for Windows, Mac and Linux, click and it opens the server, talk from the chat and the bot;
it does things on the phone and the computer; channels — YouTube, TikTok, Facebook, Instagram and any
social media — it makes the content and posts it, studies the market and directs; or at least a
marketing company that runs real ads with agents that know their tools, research, coordinate and
produce PDFs.

### P0 · «الموافقة من الشات لازم تنفّذ»

This sits above every feature item below, and it goes above them in the morning report. It is his
worst experience of the night and the purest form of the thing he is angry about.

**P0 · Approving a write from the chat must run it**
- What happens today: he asks for something that changes an account. The card appears, he presses yes,
  and nothing runs. The card is honest now — it says it did not run — but the press cannot succeed:
  the press re-sends the request id of a turn that has already completed, and the claim on that turn
  is refused.
- Done looks like: a press on the approval card runs the exact write that was shown, once, and the
  chat shows the real result from the provider. Pressing twice does not run it twice.
- Lane: ai-router deploy and gates (the router holds the claim and the approval). Reviewer: deploy lane
  reviewer.
- State: **FIXED IN THE LIVE FUNCTION, NEVER PRESSED.** This is not a live defect and it must not be
  reported as one. EVIDENCE P0: commit `4dd41bc` (02:18Z) adds `approvalContinuationId` so an approved
  press claims an id of its own instead of re-sending the finished turn's id; the deployed bundle of
  `ai-router` v332 (03:41Z, ACTIVE) was downloaded from the management API and contains
  `approvalContinuationId`, `approval_continuation` and the comment "An approved press is a new claim"
  — read at 08:23 by the program office. What is missing is a person pressing the button once.
- Closes with: one real write approved from the chat that lands on the provider, the provider's answer
  in the chat, and a second press that is refused as already used — all three captured.

### A. An agent ready for users

**A1 · One brain, one memory, on every door**
- He asked: the same person talking in the app chat, in Telegram and on the site is one conversation.
- Done looks like: a message sent in Telegram and a message sent in the app chat by the same account
  produce replies that know about each other; one account memory, one skills set, one history.
- Lane: Solina on Telegram. Reviewer: quality gate.
- State: CLAIMED — there is code for it (`a new door joins the account's conversation instead of
  starting its own`, commit 8c822ad) and a test, but no cross-door conversation was exercised.
  The door itself is proven: EVIDENCE A1: `getMe`/`getWebhookInfo` → bot `@solinassistantbot` alive,
  webhook on `telegram-webhook`, 0 pending, no last error · 04:08 · program office.
- Closes with: one real message in Telegram, then one in the app chat, showing the second knows the
  first; screenshot of both plus the stored conversation id.

**A2 · It learns a skill when he asks**
- He asked: «تقدر تتعلم مهارات».
- Done looks like: he tells her in chat "اتعلمي الطريقة دي", a candidate appears in Skills, he
  approves it, and a later request retrieves it and follows it.
- Lane: chat skills and content. Reviewer: quality gate.
- State: CLAIMED — `user_learned_skills` migration, `_shared/learned_skills.ts`, `turn_learning.ts`
  and the ai-router import are all in the repo; the live round trip is not exercised.
- Closes with: one learned skill created in a live chat, approved on the Skills page, then retrieved
  in a later turn — three screenshots and the row id.

**A3 · It receives a new skill from outside**
- He asked: «يستقبل مهارات».
- Done looks like: a skill arrives as a contribution (page or catalog) and is usable without a code
  deploy.
- Lane: chat skills and content. Reviewer: quality gate.
- State: OPEN — the catalog half is proven: EVIDENCE A3: `skills-catalog` answered with 30 families and
  179 skills, 104 available · 04:10 · program office. What is unverified is the other half: a
  contribution arriving and becoming a usable skill without a deploy. The 75 unavailable ones are not
  random: connector families (github, gmail, calendar, drive, cloudflare, supabase) are gated on a
  connection, and three single skills are gated on something else — `research.deep_search` (web-search
  key), `reading.ocr`, `reading.invoice_extract`, `design.infographic`.
- Closes with: one contribution submitted and one live request that uses it, both screenshotted.

**A4 · The loop thinks in layers and shows its steps**
- Done looks like: a compound request shows plan → steps → result in the chat, and a failed step
  shows why.
- Lane: chat skills and content. Reviewer: deploy reviewer for anything in `ai-router`.
- State: CLAIMED — the loop, roles and review rounds are in the code and in `docs/agent-roadmap-ar.md`;
  live step visibility is unverified.
- Closes with: one live compound request with the step cards captured.

**A5 · The first five minutes are worth something**
- Done looks like: a brand-new account asks one ordinary thing and gets a real answer plus one real
  action (a file, a search, an image), without hitting a wall.
- Lane: site lane + chat skills. Reviewer: quality gate.
- State: OPEN.
- Closes with: a fresh account walkthrough, five minutes, captured end to end.

**A6 · Public signup with limits and protected keys**
- Done looks like: signup open, per-user quota enforced, one person cannot reach another's keys.
- Lane: site lane + data and infra. Reviewer: security and access.
- State: OPEN.
- Closes with: two fresh accounts, one quota refusal, one cross-account attempt refused.

**A7 · Egyptian dialect that survives a model change**
- He asked: «الوكيل يتكلم مصري مع أي موديل» and the quality lab is running on it tonight.
- Done looks like: the same request answered by three different models, all Egyptian, all in her
  voice, none introducing herself again.
- Lane: chat skills and content + the overnight quality lab. Reviewer: quality gate.
- State: CLAIMED (persona fixes shipped: commit 8db5c17). Closes with the three-model transcript.

**A8 · No false "done", and every failure has a sentence**
- Done looks like: a failed action never reports success; each line of the failure matrix has a
  sentence a person can read.
- Lane: failure handling and wording. Reviewer: quality gate.
- State: OPEN — the matrix stood at 13 covered / 19 partial / 14 nothing on 10 Dec and has not moved
  in a reported way.
- Closes with: the matrix at 46/46 with one live sample per line.

**A9 · The site a person actually uses**
- Done looks like: account, people, invites, vault, skills, tasks, memory, goals all serve and work on
  a phone.
- Lane: site lane. Reviewer: quality gate.
- State: VERIFIED for "the pages are served and each one carries its own surface" — EVIDENCE A9: 13 pages fetched
  and each contains its own Arabic surface word (مهام / مهارات / شركة / الناس / دعو / ذاكرة / أهداف /
  شغل / سجل / حساب / اتصال / مساهم / سولينا), `/vault/` a 991-byte forwarder by design · 04:08 ·
  program office. OPEN for "they work signed-in on a phone".
- Closes with: a signed-in pass on a phone, one screenshot per page.

### B. Its own desktop app, and getting on the machine

**B1 · Download and run on Windows, macOS and Linux**
- Done looks like: a person downloads one thing, runs it, and the pairing code appears; no system
  install, no admin.
- Lane: Windows PC lane (owns the bridge). Reviewer: program office (probe below).
- State: **VERIFIED for the download path and the Linux/macOS runtime** — EVIDENCE B1: fetched
  `/connect/download/solina-setup.bat` (200, 3,752 B), `.sh` (200, 3,559 B), the three Node 26.15.0
  archives (all 200) and the three bridge files from raw.githubusercontent (all 200); ran
  `node bridge/solina-bridge.mjs` and it reached the relay and printed `EKUP-56G6` ·
  04:06–04:17 · program office.
- Windows execution of the `.bat` on a real Windows machine is OPEN (B1w) — nothing here can run it.
- Probe: the curl set above + `timeout 20 node bridge/solina-bridge.mjs` printing a
  `https://solina.suly.cloud/connect?code=` line.

**B1w · The Windows installer runs on a clean Windows machine**
- Done looks like: the `.bat` on a fresh Windows (no Node, no git) reaches a pairing code.
- Lane: Windows PC lane. Reviewer: program office.
- State: OPEN — needs a Windows machine; his PC or a runner.
- Closes with: a screen recording of the run on his PC, or a GitHub Actions Windows job log.

**B2 · A real desktop app: one file, double-click, no terminal**
- He asked: «اعمل له الملف بتاعه على الويندوز والماك واللينكس… اضغط عليه يفتح لي السيرفر».
- Done looks like: a `.exe`, a `.dmg` and an AppImage/deb; double-click; a window opens; the pairing
  code and the chat are in that window; no Node, no console.
- Lane: **Windows PC lane** (main assigned the desktop app there at 04:10, together with the Windows
  installer on his own machine). Reviewer: program office.
- State: OPEN — nothing in the repo packages this (grep: no electron, no tauri, no installer config).
- What the lane will hit, measured tonight so nobody rediscovers it:
  - Every workflow in `.github/workflows/` runs on `ubuntu-latest`. There is no Windows or macOS
    runner, so nothing can be built for those systems from here as things stand.
  - The saved GitHub token **cannot touch workflow files**: a push that modifies any file under
    `.github/workflows/` is rejected with `refusing to allow a Personal Access Token to create or
    update workflow … without 'workflow' scope` (probed 04:10, branch deleted afterwards). So adding
    a Windows/macOS build job is his action, not a lane's: either he adds the `workflow` scope to the
    token in the vault or he pastes the job himself.
  - macOS builds need a macOS runner; that is a paid runner-minutes decision.
- Closes with: three artifacts downloadable from the site, each opened on its own OS, with the window
  visible and a message sent through it.

**B3 · It opens the server itself**
- He asked: «اضغط عليه يفتح لي السيرفر».
- Done looks like: the app starts the bridge, pairs, and stays connected with no browser step; a
  closed laptop and a reopened one reconnect without a new code.
- Lane: Windows PC lane (bridge behaviour), then the desktop lane for the wrapper.
- State: OPEN.
- Closes with: close the app, reopen it, ask her something on the machine, get the answer.

**B4 · Chat and bot both reach the computer**
- Done looks like: one request from the app chat and one from Telegram, both executed on the paired
  machine with the approval card.
- Lane: Windows PC lane + Solina on Telegram. Reviewer: quality gate.
- State: CLAIMED — `device-relay` is deployed and the card goes to the account's Telegram chat; not
  exercised end to end.
- Closes with: two executions, two approval cards, screenshots of both.

**B5 · Signed builds**
- Done looks like: Windows and macOS stop warning about an unknown publisher.
- Lane: desktop lane. Reviewer: program office.
- State: OPEN, and it costs money (certificates). It is not needed for the first people he sends it to.

### C. Doing things on the phone and the computer

**C1 · The computer: read, list, run — with his approval**
- Done looks like: she reads a file and lists a folder without asking; she runs a command only after
  the card in the chat shows the exact command and he approves.
- Lane: Windows PC lane. Reviewer: program office (live probe).
- State: CLAIMED for the live round trip; the safety layer is VERIFIED — EVIDENCE C1: imported
  `bridge/lib/exec.mjs` and ran the policy directly · 04:09 · program office:
  - `fs.write` → approval · `shell.run` → approval · `fs.read` of `.env`/`id_rsa` → approval ("الملف ده
    ممكن يكون فيه كلمة سر").
  - `execute('fs.read', '/etc/passwd')` outside the allowed roots → refused with «المسار ده برّه الأماكن
    المسموح بيها: /etc/passwd».
- **The defect this office found at 04:09 was fixed the same night.** `classify('fs.read',
  {path: '/etc/passwd'})` used to answer `auto`; it now answers `refuse` with «المسار ده برّه الأماكن
  المسموح بيها», and `execute` refuses as well. EVIDENCE C1b: re-ran the same probe at 06:08 ·
  program office → `refuse`, and the bridge's own tests still pass 7/7. The sweep now carries this as a
  regression guard, so if it ever answers `auto` again the table goes REGRESSED.
- Closes with: one read, one refused write, one approved command — all on his machine.

**C2 · The phone**
- He asked: «يقدر يعمل لي حاجات على الموبايل».
- Done looks like: a stated, honest boundary: what she can do on the phone today, and what she cannot.
- Lane: **none** — the Android app exists (`apps/mobile`) but no lane owns phone actions.
- State: OPEN. The honest answer today is "nothing on the phone itself; the phone app is a door to
  the same agent".
- Closes with: either a real phone capability with evidence, or one sentence in the site's language
  saying what is and is not possible, reviewed by him.

**C3 · Every changing action asks once, and only once**
- Done looks like: the approval is tied to the exact action, consumed atomically, and a retried
  request cannot execute twice.
- Lane: integrations and connect. Reviewer: security and access.
- State: CLAIMED (migration 049, single-use approval). Closes with a live double-submit test.

### D. Channels: the content, the posting, the market

**D1 · Content written for each platform, in his voice**
- Done looks like: one idea becomes a post for each platform, in Egyptian Arabic, in the right length
  and shape for that platform.
- Lane: chat skills and content. Reviewer: quality gate.
- State: CLAIMED — `skills/families/content.ts` recognises YouTube, TikTok, Instagram, Facebook,
  LinkedIn, X; writing is a skill, not a posting path.
- Closes with: one idea → four platform drafts, captured.

**D2 · Real posting to YouTube, TikTok, Facebook, Instagram**
- He asked: «هو بيعمل المحتوى وينزله».
- Done looks like: a post appears on his own account, from her, with the link back.
- Lane: **none yet**, and it cannot start without him: posting needs his accounts and an app
  registration per platform (YouTube/Google, Meta for Facebook+Instagram, TikTok for developers).
- State: **BLOCKED-OWNER** — his Instinct vault holds no social credential of any kind (17 entries,
  measured tonight). Building against nothing would be another false "done".
- What he has to give: which accounts, and admin access to create the app registration on each
  platform (Meta needs a business verification; TikTok needs an app review).
- Closes with: one post per platform, each with its live URL, posted by her.

**D3 · Studies the market and decides the direction**
- Done looks like: before content, a short study of what works in his field, with sources, and a
  decision she can defend.
- Lane: chat skills and content (research skill). Reviewer: quality gate.
- State: CLAIMED, and the one skill it needs is unavailable. The catalog's own reason, read at 04:12:
  `research.deep_search` is `ported_needs_key` with «محتاجة مفتاح بحث على الويب، ولسه ما اتظبطش في
  إعدادات المشروع». So a market study cannot be produced by the deployed system today. Whether the
  search key is missing or present-but-unwired is the keys-to-capability lane's to answer, not this
  file's to guess. No live study was produced.
- Closes with: one study for his own field, sourced, and one content plan derived from it.

**D4 · A calendar of posts that actually fires**
- Done looks like: posts scheduled, a run at the scheduled time, and a report of what went out.
- Lane: tasks and scheduling (the scheduler exists). Reviewer: quality gate.
- State: OPEN for posting (depends on D2); the scheduler itself is built for tasks.
- Closes with: a scheduled content job that fires and reports.

**D5 · The numbers come back**
- Done looks like: views, reach and engagement land in the daily report.
- Lane: none yet. State: OPEN, depends on D2.

### E. The marketing company that runs real ads

**E1 · The company: departments, a manager, routing, a reviewer**
- He asked: «شركة… أقسام ومدير وأوامر ومراجعة».
- Done looks like: he types a name and a field, gets the departments, sends a task, watches it route
  and come back reviewed.
- Lane: virtual company surface. Reviewer: quality gate.
- State: CLAIMED — the deployment half is proven: EVIDENCE E1: management API → `company` function
  v18 ACTIVE, updated 01:37Z; `/company/` serves 200, 104,756 B; roster/routing/team/review code and
  tests present · 04:08 · program office. What is not proven is the live round trip: a real task
  routed, worked, reviewed and delivered on the published page.
- Closes with: one live task end to end on the published page, with the run id.

**E2 · Departments deliver work instead of refusing**
- He asked for a company that produces, not one that says «ما نفّذتش الطلب ده».
- Done looks like: the same two samples that refused now come back with the deliverable, and a
  reviewer holds anything weak instead of a department refusing.
- Lane: departments must deliver. Reviewer: quality gate.
- State: OPEN — this is a live defect with two recorded samples.
- Closes with: the two recorded objectives producing real work.

**E3 · Real ads, with real numbers**
- He asked: «شركة حقيقية أرقامهم مضمونة».
- Done looks like: a campaign created in his own ad account, spend he approved, and results read back.
- State: **BLOCKED-OWNER** — needs his ad accounts (Meta/Google/TikTok) and a budget he approves.
- **What we cannot promise:** guaranteed numbers. What we can promise is a real campaign, real spend
  inside a ceiling he sets, and the real numbers read back from the platform. Writing "أرقامهم مضمونة"
  anywhere is a promise no one can keep, and this file will not carry it.
- Closes with: one campaign live, its spend, and the platform's own report.

**E4 · Deliverables: PDFs, documents, decks**
- Done looks like: she produces a PDF report and a deck and delivers the files in the chat.
- Lane: chat skills and content. Reviewer: quality gate.
- State: CLAIMED — `skills/lib/documents.ts`, `pdf_edit.ts`, `studio/documents/pdf.ts` and tests
  exist. The quality gate lane exercised the skill boundary on 14 Dec 02:33: PDF merge and 90°
  rotation pass, metadata correct; a split request returns `unknown_action` (Studio has split, we do
  not — a parity gap). That is the reviewer's evidence for the generator; delivery in the chat is
  still unproven.
- Closes with: one generated PDF opened and checked page by page, delivered in a real chat.

**E5 · Coordination: the daybook, the 8pm report, the meeting room**
- Done looks like: a daily record of what each department did, a report at 8pm, and a place to meet.
- Lane: virtual company surface. Reviewer: quality gate.
- State: CLAIMED (daybook store, report delivery test in the repo). Closes with one day's record and
  one delivered report.

### F. Load, security, more than one user, and feeling like a real company

He added these at 04:08 while falling asleep: what happens under many requests at once; what an
attacker could do; more than one person on the system without seeing each other's data; and the
quality bar he keeps repeating — organised, smart, friendly, suggesting things instead of waiting.

**F1 · Load and pressure**
- Done looks like: a stated ceiling with evidence — how many requests at once before it breaks, where
  it breaks first, and what a person sees when it does (a plain sentence, not a hang).
- Lane: data and infra. Reviewer: program office.
- State: OPEN — no ceiling found yet, but a first measured baseline exists. EVIDENCE F1 · 04:09 ·
  program office, from this office, not from a lane:
  - `https://solina.suly.cloud/` — 200 requests at concurrency 25: 118 req/s, p50 181 ms, p95 393 ms,
    max 468 ms, 0 errors.
  - `https://solina.suly.cloud/company/` — 100 at 20: 172 req/s, p50 63 ms, p95 228 ms, 0 errors.
  - `telegram-webhook` GET — 30 at concurrency 5: all 200, p50 36 ms but p95 714 ms; the tail is the
    function's cold path and it is the first thing to watch.
- What is still unknown, and is the actual item: the load at which it breaks, what breaks first, and
  what a person sees when it does.
- Closes with: a pressure run against `ai-router` and `telegram-webhook` with a real signed-in session,
  the number where it degrades, and the first component to give.

**F2 · Security and vulnerability**
- Done looks like: an attacker's list — what is reachable without signing in, what a signed-in user can
  reach that is not theirs, what a leaked key buys, and what is done about each.
- Lane: security and access (it owns this audit). Reviewer: program office.
- State: OPEN — the audit lane exists and is working; nothing has come back to this file yet. What the
  program office measured on its own, 04:10: HTTP→HTTPS 301 good; `company` and `ai-router` answer 401
  without a token; `skills-catalog` answers an anonymous POST with the whole catalog; the site sends
  no HSTS, CSP, X-Frame-Options or Referrer-Policy; functions send `access-control-allow-origin: *`.
  None of these is proven harmless yet, and none is proven harmful — they are what the security lane
  has to rule on.
- Closes with: the list with severity and evidence, plus each finding either fixed or accepted in
  writing.

**F3 · More than one user, and nobody sees anybody**
- Done looks like: two real accounts side by side — separate memory, separate skills, separate vault,
  separate limits — and an attempt from one to read the other's data refused at the database, not just
  in the UI.
- Lane: integrations and connect (identity and permissions) + data and infra (row-level security).
  Reviewer: security and access.
- State: OPEN.
- Closes with: a two-account run with the refusal captured, and the RLS policy that produced it named.

**F4 · It feels like a real company: organised, smart, friendly, and it suggests**
- Done looks like: she opens with what she would do next instead of waiting to be asked; a task comes
  back organised with the parts named; the tone stays warm and Egyptian.
- Lane: chat skills and content + the overnight quality lab. Reviewer: quality gate.
- State: OPEN as a bar to meet — pieces of it exist (persona commits, the company daybook), nothing
  measures it.
- Closes with: five captured conversations scored against the bar, and the score written here.

### G. Captured ideas: the quiet corner, the learning section, the voice mode

Three things he asked for as products, all captured, none built tonight. They belong together in the
morning report, marked as captured and not built.

He asked for this at 04:10, as a product idea rather than a fix: a corner inside Solina — he called it
«الركن الهادي» or «ركن الأصدقاء» — where he and she play together, and she remembers the results, who
won and what they played, and talks about it the way a friend would. She can also suggest doing
something together, watching a film inside the app for example. It lives in his own app and site, not
on someone else's platform. It is a retention idea, and its test is whether it feels like a friend.

**G1 · The quiet corner exists and remembers**
- Done looks like: a page in the app and on the site where a game can be started, played and finished;
  the result is stored per account; and in a later conversation, without being asked, she refers to
  the last game the way a person would ("غلبتني امبارح في كذا").
- Lane: chat skills and content (the games and the voice) + site lane (the surface). Reviewer: quality
  gate.
- State: **SHIPPED, proof level L2 — not proven in his hands.** Live at `solina.suly.cloud/corner/`,
  marker `da2e1b09`. EVIDENCE (lane, 05:xx): 37 tests; a parity script where the page engine and the TS
  engine played 40 seeded games board for board; one real game played on the live page. EVIDENCE
  (program office, 06:05): `/corner/` serves 200, 556,133 B, and carries «الركن». Still unproven: a
  second session where she brings the result up unasked (that is A1).
- The dependency worth naming: the whole idea rests on A1 being real. If the same account does not
  carry one memory across the app and the bot, the corner is a log, not a friend.
- Closes with: one game played in the app, one played in the bot, and a third conversation where she
  brings the result up first, unasked — captured.

### H. The seven families that have nothing usable

Main's order at 04:12: top of the night's work. Order: gmail, github, research, calendar, then the
rest. Lane: chat skills and content. Reviewer: quality gate. **Evidence for every one is one real call
against his real account, the request and the result captured, and the family's usable count after it.**
Each family is stated as *false negative*, *blocked on his tap*, *broken behind a working connection*,
*a missing key*, or *runner not built* — never as one undifferentiated "not working", and never from
the catalog alone. A family still empty at 08:15 reads empty.

**H1 · Gmail, 22 skills — connected, and the catalog says zero**
- The connections page says connected (04:13). The catalog says 0 of 22 with "needs a connected
  account". One of them is lying, and the person's experience is what matters.
- Owner: integrations and connect (the connection and the catalog's input) + chat skills (the runner).
  Reviewer: quality gate.
- Closes with: one real read of his own inbox through the deployed system, and the catalog's count for
  gmail moved to 22 of 22 — both captured, same minute.

**H2 · GitHub, 25 skills — connected, runner works, catalog says zero**
- A real list-repos and get-file-content succeeded at 04:12 through our own app; the connections page
  says connected; the catalog says 0 of 25.
- Closes with: the same call made as a signed-in user through the deployed path, and the count after.

**H3 · Research, 1 skill — a missing key**
- The keys lane is adding the web-search key tonight.
- Closes with: the key wired and `research.deep_search` answering one question with sources; count after.

**H4 · Calendar, 11 skills — blocked on his tap**
- Not connected. Google asked for identity verification on his device during tonight's attempt, which
  is expected from a browser that keeps nothing; the integrations lane retries on the saving browser
  at 04:45.
- Closes with: one real list of his own events, and one event created and then deleted; count after.

**H5 · Drive, 8 skills — connected and broken**
- «مربوط، بس مش قادر يشتغل». This is the worst shape of the seven: the person did what was asked and
  it still does not work, and nothing tells him why.
- Owner: integrations and connect. Reviewer: quality gate.
- Closes with: the failure reproduced with its provider error written down, then one real search of his
  own Drive returning a real file; count after.

**H6 · Supabase, 2 skills — not connected**
- Closes with: the connection made, one real project read; count after. If there is no runner behind it,
  that is the finding instead.

**H7 · Cloudflare, 3 skills — runner not ported**
- The catalog's own words: it needs part of Studio moved to this platform first. The one of the seven
  that is real work rather than a connection.
- Closes with: one real zone read on his account; count after.

**H8 · One tap connects a family**
- He should not have to hunt for the connected-apps screen to get 41 skills. A connect control on the
  skills screen, on the family that is empty, that starts the same OAuth and comes back to the same
  place.
- Lane: site lane + integrations and connect. Reviewer: quality gate.
- Closes with: tapping it on an empty family connects the account and the family's count moves, in one
  flow, captured.

**H9 · The catalog must agree with the connections page**
- The root cause of H1 and H2: a connected account is counted as nothing. Every "0 of N" the product
  shows a person must be checked against the connection that actually exists, and the two must not
  disagree about the same account.
- Lane: integrations and connect (the catalog's availability input) + chat skills. Reviewer: quality
  gate.
- Closes with: gmail and github both reading their real counts while connected, and one disconnected
  family still reading zero — the two cases told apart in the same view.

**G2 · «قسم التعلم» — a teacher, not a quiz app**
- He asked at 04:15: he adds a book, lectures or any material; she reads it back and quizzes him —
  «في الدرس الثالث: ١٠ + ١٠ كام؟» → «٢٠» → «برافو، طاوع حلّ السؤال ده». She remembers where he got to
  and jokes with him.
- Done looks like: material added, a lesson read, a question asked in his dialect, his answer judged,
  the next question following from it, and the next day she picks up at the same place without being
  told.
- Lane: chat skills and content. Reviewer: quality gate.
- State: OPEN, not built. What exists to build on: the `study` family (summary, flashcards, quiz,
  explain, plan, exam-ready), `courses` (create, lesson, progress, finish) and `teach.lesson_audit`,
  all nine catalogued as available — and the skills are not the product; the memory of where he got to is.
- State: **SHIPPED, proof level L2 — not proven in his hands.** Live at `solina.suly.cloud/learn/`,
  marker `ba7761ac`; `ai-router` v332 carries `study_action` and the four study skills. EVIDENCE (lane,
  05:xx): 433 tests; SQL run on real Postgres including a second account and a rollback; PDF intake
  with the Arabic letter-order fix. EVIDENCE (program office, 06:05): `/learn/` serves 200, 526,032 B,
  title «قسم التعلم — سولينا», carries «الدرس». Still unproven: a second day picking up where he left off.
- Dependency, the same one as G1: one memory per account (A1). Without it this is a quiz app.
- Closes with: one real material, one lesson, one quiz exchange in his dialect, and the next day's
  session continuing from it — captured.

**G3 · «وضع الصوت» — talk, vent, think out loud, and she acts on it**
- He asked at 04:15: a voice mode where he can talk, vent and think out loud, she remembers what he
  said and then acts on it. Many voice services, and good Arabic voice.
- Done looks like: he speaks a thought out loud, she answers in voice, remembers it later, and when the
  thought contained something to do, she offers to do it and does it after his yes.
- Lane: chat skills and content (voice in/out) + Solina on Telegram (the microphone he already uses).
  Reviewer: quality gate.
- State: OPEN, not built. What exists: the `voice` family's four skills are available, but they are
  note-taking and summarising (meeting notes, voice summary, lecture notes, interview practice) — not a
  conversation. The gap is the mode, not the transcription.
- State: **SHIPPED, proof level L1 — and this one is unproven until he sends one real voice note.**
  `telegram-webhook` v62 and `ai-router` v332 are live with it. EVIDENCE (lane, 05:xx): 175 tests in
  telegram-webhook, 10 of them new. No real voice note has been through it.
- Dependencies: A1 for memory, and working voice in and out on the door he uses.
- Closes with: one spoken exchange where she remembers it the next day and acts on it, captured.

**G4 · Arabic voice quality**
- He said the voice itself gets its own discussion later. Recorded here so it is not lost and not used
  as an excuse: the mode in G3 is separate from how good the voice sounds.
- Lane: none yet. Reviewer: quality gate.
- State: OPEN — a question for him as much as a build: which voice, in which dialect, and whether his
  own voice is used.
- Closes with: his choice, and one sample he approves.

## 3. The review table

Checked by the program office on a 4-hour sweep, and independently by the quality gate lane before any
item is allowed to become VERIFIED. A failing probe moves the item to REGRESSED with the output that
failed, in this table, not in a message.

**Sweep at 08:20 on 14 Dec: eleven probes, all pass, nothing regressed.** The deploy probe still reads
RED on `691cf1b` for the marker reason in defect 5, not for a broken build. Every row below was
re-checked in that sweep; only the rows whose evidence changed carry a new line.

| ID | State | Last checked | By | Probe result | Next due |
|---|---|---|---|---|---|
| A1 | CLAIMED | 14 Dec 04:20 | program office | not exercised | 14 Dec 08:20 |
| A2 | CLAIMED | 14 Dec 04:20 | program office | not exercised | 14 Dec 08:20 |
| A3 | OPEN | 14 Dec 04:20 | program office | no probe yet | 14 Dec 08:20 |
| A4 | CLAIMED | 14 Dec 04:20 | program office | not exercised | 14 Dec 08:20 |
| A5 | OPEN | 14 Dec 04:20 | program office | no probe yet | 14 Dec 08:20 |
| A6 | OPEN | 14 Dec 04:20 | program office | no probe yet | 14 Dec 08:20 |
| A7 | CLAIMED | 14 Dec 04:20 | program office | quality lab running | 14 Dec 08:20 |
| A8 | OPEN | 14 Dec 04:20 | program office | matrix 13/19/14 from 10 Dec | 14 Dec 08:20 |
| A9 | VERIFIED (pages + surfaces) | 14 Dec 04:08 | program office | 13 pages, each carries its own surface | 14 Dec 08:20 |
| B1 | VERIFIED | 14 Dec 04:17 | program office | downloads + bridge run, code EKUP-56G6 | 14 Dec 08:20 |
| B1w | OPEN | 14 Dec 04:17 | program office | needs a Windows machine | 14 Dec 08:20 |
| B2 | OPEN | 14 Dec 04:20 | program office | no packaging in repo | 14 Dec 08:20 |
| B3 | OPEN | 14 Dec 04:20 | program office | no probe yet | 14 Dec 08:20 |
| B4 | CLAIMED | 14 Dec 04:20 | program office | not exercised | 14 Dec 08:20 |
| B5 | OPEN | 14 Dec 04:20 | program office | needs certificates | 14 Dec 08:20 |
| C1 | CLAIMED (policy VERIFIED, defect found and fixed) | 14 Dec 06:08 | program office | approval rules hold; out-of-root read refused by classify and execute; tests 7/7 | 14 Dec 08:20 |
| C2 | OPEN | 14 Dec 04:20 | program office | no lane | 14 Dec 08:20 |
| C3 | CLAIMED | 14 Dec 04:20 | program office | not exercised | 14 Dec 08:20 |
| D1 | CLAIMED | 14 Dec 04:20 | program office | not exercised | 14 Dec 08:20 |
| D2 | BLOCKED-OWNER | 14 Dec 04:12 | program office | no social credential in the vault | 15 Dec 04:20 |
| D3 | CLAIMED | 14 Dec 04:20 | program office | not exercised | 14 Dec 08:20 |
| D4 | OPEN | 14 Dec 04:20 | program office | depends on D2 | 15 Dec 04:20 |
| D5 | OPEN | 14 Dec 04:20 | program office | depends on D2 | 15 Dec 04:20 |
| E1 | CLAIMED (deployment VERIFIED) | 14 Dec 04:08 | program office | company v18 ACTIVE; page 200; live round trip not run | 14 Dec 08:20 |
| E2 | OPEN | 14 Dec 04:20 | program office | live defect, 2 samples | 14 Dec 08:20 |
| E3 | BLOCKED-OWNER | 14 Dec 04:20 | program office | no ad account, no budget | 15 Dec 04:20 |
| E4 | CLAIMED | 14 Dec 04:20 | program office | not exercised | 14 Dec 08:20 |
| E5 | CLAIMED | 14 Dec 04:20 | program office | not exercised | 14 Dec 08:20 |
| F1 | OPEN (baseline measured) | 14 Dec 04:09 | program office | 118 req/s at 25 concurrent, 0 errors; webhook p95 714 ms | 14 Dec 08:20 |
| F2 | OPEN | 14 Dec 04:25 | program office | audit lane working, nothing returned | 14 Dec 08:20 |
| F3 | OPEN | 14 Dec 04:25 | program office | no two-account run | 14 Dec 08:20 |
| F4 | OPEN | 14 Dec 04:25 | program office | no bar measured yet | 14 Dec 08:20 |
| G1 | SHIPPED L2 | 14 Dec 06:05 | program office + lane | /corner/ 200, 556 KB; 40-game parity; one real game | 14 Dec 08:20 |
| G2 | SHIPPED L2 | 14 Dec 06:05 | program office + lane | /learn/ 200, 526 KB; ai-router v332; 433 tests | 14 Dec 08:20 |
| G3 | SHIPPED L1 | 14 Dec 06:05 | program office + lane | tg-webhook v62; 175 tests; no real voice note yet | 14 Dec 08:20 |
| G4 | OPEN (question for him) | 14 Dec 04:15 | program office | which voice, which dialect | 15 Dec 04:20 |
| H1 | OPEN (false negative) | 14 Dec 04:13 | program office | catalog 0/22; connections page says connected | 14 Dec 08:20 |
| H2 | OPEN (false negative) | 14 Dec 04:13 | program office | catalog 0/25; connected; runner proven | 14 Dec 08:20 |
| H3 | OPEN (key missing) | 14 Dec 04:13 | program office | 0/1 | 14 Dec 08:20 |
| H4 | OPEN (blocked on his tap) | 14 Dec 04:13 | program office | 0/11; Google identity check | 14 Dec 08:20 |
| H5 | OPEN (connected but broken) | 14 Dec 04:13 | program office | 0/8; «مربوط، بس مش قادر يشتغل» | 14 Dec 08:20 |
| H6 | OPEN (not connected) | 14 Dec 04:13 | program office | 0/2 | 14 Dec 08:20 |
| H7 | OPEN (runner not ported) | 14 Dec 04:13 | program office | 0/3 | 14 Dec 08:20 |
| H8 | OPEN | 14 Dec 04:13 | program office | not built | 14 Dec 08:20 |
| H9 | OPEN | 14 Dec 04:13 | program office | catalog and connections page disagree | 14 Dec 08:20 |
| P0 | SHIPPED L2 (fix live, never pressed) | 14 Dec 08:23 | program office | ai-router v332 bundle carries approvalContinuationId; no real press yet | 14 Dec 12:20 |

Count at 08:23 on 14 Dec: **2 VERIFIED**, 4 SHIPPED (3 at proof level L2, 1 at L1), 12 CLAIMED, 26 OPEN, 2 BLOCKED-OWNER, 0 REGRESSED — 46 items.

### The probes are a program, not a habit

`scripts/program/probe.mjs` runs the probes for the items that have them and prints one line each.
It fetches the live pages, the installers and their runtimes, starts the bridge and looks for a real
pairing code, and reports whether a desktop build exists at all. Nothing in it reads a lane's report.

```
node scripts/program/probe.mjs
PASS    A9      every site page is served — 17 pages served (643ms)
PASS    B1      the installers' files and runtimes resolve — 8 files resolve (301ms)
PASS    B1-run  the bridge starts and reaches the relay — pairing code NW44-TDCV offered at https://solina.suly.cloud/connect (30004ms)
PASS    E1      the company code and its page exist — company code present, page served (38ms)
ABSENT  B2      a desktop app exists in the repo (report only) — no desktop packaging in the repo (0ms)
PASS    A1      the Telegram door is alive and wired — @solinassistantbot alive, webhook 0 pending, no last error (958ms)
PASS    A3      the skills catalog answers, and how much of it is usable — 30 families, 180 skills, catalog says 104 available (the catalog under-counts connected accounts - H9) | gmail 0/22, github 0/26, research 0/1, calendar 0/11, drive 0/8, supabase 0/2, cloudflare 0/3 (274ms)
PASS    E1-deploy every deployed function is ACTIVE — 24 functions ACTIVE, ai-router v332 (193ms)
ABSENT  deploy  the publish pipeline on release/v1 (report only) — RED - Deploy SULY Production null on 998a719 at 2026-12-14T04:08:28Z (339ms)
PASS    C1-policy the bridge asks before it changes anything, and refuses outside its folders — approval rules hold; an out-of-root read is refused by classify itself (refuse) and by execute (3ms)
PASS    C1-tests the bridge's own tests still pass — pass 7, fail 0 (702ms)

all probes passed
```

The probes that need a person — a signed-in page, a real message, his machine — are listed as OPEN
with the reason, not faked.

### How the sweep runs

1. Every 4 hours the program office wakes, reads this table, and runs each probe itself. Probes are
   the commands written in each item's "closes with" line and in section 1.
2. A probe that fails: the item's state becomes REGRESSED, the failing output is pasted under the
   item, and the lane that owns it is told through the main agent, with the output, not a summary.
3. A lane that reports an item done: the item becomes CLAIMED until the quality gate lane's own probe
   passes. Only then VERIFIED, with both evidence lines.
4. The counts in the line above are recomputed every sweep. A count that goes down without a matching
   REGRESSED line is itself a defect in this file.

## 4. The proof ladder — tests are not the proof, a real turn is

He said it at 04:05: green tests have failed in his hands before. So every shipped thing carries a
level, and nothing is reported to him above its level.

- **L0** — nothing has been run.
- **L1** — tests only: unit or integration, in CI or locally.
- **L2** — exercised by us against the live deployed thing: a real page, a real call, a real game,
  with an evidence line.
- **L3** — exercised by him, in his hands, in a real turn.

**L1 is never called "works".** A suite of 433 tests is a good sign and it is not proof.

### The checklist: behaviour, observed

This is the list he asked for, and it is the only one that counts for the morning report. Each row is a
thing a person can watch happen, not a test name.

| Behaviour a person can watch | Level | Where the evidence is |
|---|---|---|
| A message in Telegram gets a reply that knows the previous exchange | L1 | code and tests; no cross-door turn run |
| He asks her to learn a way of doing something, approves it, and a later turn uses it | L0 | nothing run end to end |
| Pressing yes on an approval card runs the write, once, and shows the provider's answer | L0 | P0 — the press is refused today |
| A game played in the corner, and her bringing it up the next day, unasked | L2 for the game, L0 for the recall | `/corner/` live, one real game; the recall is A1 |
| Material added to the learning section, a quiz, and the next day continuing from it | L2 for the quiz, L0 for the next day | `/learn/` live, PDF intake proven; the next day is A1 |
| A voice note in, a voice answer back, and the content remembered | L0 | v62 shipped, no real voice note has been through it |
| A company task that fires at 20:00 and delivers its report | L0 | scheduler v29 live; the fire has not been watched |
| The sentry selftest answering one call | L0 | deployed as v1, never called |
| Reading his own Gmail through the product | L0 | connected, and the catalog still says zero |
| Searching his own Drive through the product | L0 | connected and broken |

### The proof gaps, kept separate from the work

These are not features. They are the places where work exists and no human has watched it happen. They
lead the morning report:

1. **The end-to-end save-and-recall turn** — she is told something, and a later turn uses it. Nothing
   has watched this.
2. **The approval press** — P0. The fix is live in ai-router v332 and nobody has pressed the button
   once. Not a broken loop; an unproven one.
3. **The 20:00 company fire** — the scheduler is live; nobody has watched a task fire and report.
4. **The sentry selftest call** — deployed as v1 and never called once.
5. **The real voice note** — G3 is shipped and unproven until he sends one.
6. **The next day** — G1 and G2 both promise remembering, and neither has had a next day yet.

## 5. Not verifiable tonight, and why

- The Windows `.bat` on a clean Windows machine: no Windows machine in this environment (B1w).
- Signed-in site flows (skills approval, task run, company task, vault): no signed-in session belongs
  to this office; every page was fetched anonymously. A9 and E1 stay CLAIMED for behaviour.
- Deployed function status and versions: read (section 1). **Applied migrations**: not verified — the
  deploy lane holds that path and this office has no database credential for the Solina project.
- The Telegram bot answering him: needs a real message from him; the quality lab owns that tonight.
- Posting to any social platform (D2) and running any ad (E3): no accounts, no budget.

## 6. Defects this office found by exercising the thing

1. ~~**`classify` disagrees with `execute` on a path outside the allowed folders** (C1).~~ **Fixed
   14 Dec, verified 06:08**: `classify` now refuses an out-of-root read itself, and the sweep guards it.
2. **`docs/architecture/virtual-company.md` says nothing is deployed** while `company` runs at v18 and
   `/company/` serves. A reader would believe the opposite of the truth. Owner: virtual company surface.
3. **Two of the three Supabase tokens in the vault cannot read the project** (`projects_read` missing).
   Any lane that tries to verify a deployment with them gets a 403 and may read it as "unavailable".
   Owner: whoever holds the vault deposit, through main.
4. **Studio has PDF split, we do not** (`unknown_action`) — a parity gap the quality gate lane found on
   14 Dec 02:33. Owner: chat skills and content.
5. **Nothing publishes because no release marker follows the code.** Every code commit to `release/v1`
   leaves the branch's newest commit a code change, and the publish workflow refuses it by design
   («Publishing is blocked. The newest commit on release/v1 is not a release marker»). The lanes push
   work and the marker never lands, so the site and the functions sit on the last marked revision while
   the repo moves ahead. Owner: the deploy lane. Fix: a marker commit after each batch, or a rule that
   only the deploy lane pushes to `release/v1` and it always ends with the marker.
6. **75 of the 179 catalogued skills cannot be used**, and one of them is research — the family a
   market study or a content plan depends on. A person reading the catalog sees the skill and gets
   nothing. Either the skill becomes available or it should not be advertised as available. Owner:
   chat skills and content, with integrations and connect for the connector families.

None of these is a false "done" by a lane. Each is a place where a document or a token says one thing
and the running system says another, which is the same failure he is angry about, one layer down.

## 7. Log

- 14 Dec 04:20 EET — file created. Section 1 measured. B1 and A9 set VERIFIED with evidence; everything
  else CLAIMED/OPEN/BLOCKED as listed. Review cadence 4 hours, first sweep 08:20.
- 14 Dec 04:25 EET — probe program added and run (all probes pass, desktop build absent). Telegram door
  and every deployed function measured; company deployment confirmed at v18. Two of the three Supabase
  tokens in the vault cannot read the project — recorded in section 1. Four items added from his 04:08
  note (F1 load, F2 security, F3 multi-user, F4 company feel). Two dead links between doc and reality
  found: `docs/architecture/virtual-company.md` says nothing is deployed while the function is live at
  v18; the review table itself had no probe for half its rows. Both are corrected here.
- 14 Dec 04:30 EET — second round of outside probes: every page checked for its own surface (all
  carry it); a load baseline measured on the site and on `telegram-webhook`; the bridge's own policy
  exercised directly, which found a real defect (`classify` says `auto` for a read outside the allowed
  folders; `execute` still refuses it) — logged under C1 for the Windows PC lane. A9 strengthened,
  F1 given a baseline, E4 given the quality gate's own evidence.
- 14 Dec 04:30 EET — the sweep grew to nine probes so the table is re-checked, not re-argued: the
  Telegram door, every deployed function's status and version, the bridge's approval policy, and the
  bridge's own tests (7/7). All pass; the desktop build is still absent.
- 14 Dec 04:10 EET — probed the GitHub token's reach: it cannot modify `.github/workflows/` (`workflow`
  scope missing), which is why no Windows or macOS build job can be added from here. Recorded under B2
  as a thing only he can unblock.
- 14 Dec 04:10 EET — main routed three things: the bridge defect to the Windows PC lane (which now also
  owns the desktop app), the workflow scope and the social accounts into his morning report. Two
  standing rules added above (the right Supabase token; nothing built on a blocked item). Skill
  catalog measured: 30 families, 179 skills, 104 available. Site security posture measured and handed
  to the security lane as inputs, not verdicts.
- 14 Dec 04:11 EET — his 04:10 idea recorded as G1, the quiet corner: play, and a friend who remembers.
  OPEN, not to be built tonight, with the dependency on A1 written down. The sweep grew a tenth probe
  that tracks how much of the skill catalog is actually usable (104 of 179 today). Read the catalog's
  own reasons for the unavailable ones: `research.deep_search` is `ported_needs_key` waiting on a
  web-search key, which is the single fact that makes D3 unbuildable today.
- 14 Dec 04:12 EET — main made the seven empty families the top of the night's work. They are now H1-H7,
  one item each, with the same closing evidence (one real call against his real account) and a
  before/after usable count per family in section 1. A family still empty at 08:15 will read empty.
- 14 Dec 04:13 EET — main's correction folded in, and it matters: the families are empty for three
  different reasons, not one. gmail, calendar and drive are 41 skills behind a single Google
  connection; github's runner works and only the per-user connection is missing; research is one key;
  cloudflare is the only genuine build gap; supabase is disputed (the catalog says connection, main
  says no family) and one real call settles it. Added H8, the one-tap connect control.
- 14 Dec 04:14 EET — P0 added at main's order: approving a write from the chat does not run it, because
  the press re-sends the request id of a completed turn and the claim is refused. It is placed above
  every feature item and it leads the morning report. Owner: airouter deploy and gates; reviewer: the
  deploy lane reviewer.
- 14 Dec 04:15 EET — main read the connections page in his session: gmail connected, github connected,
  drive connected but broken, calendar not connected, supabase not connected. The catalog was telling us
  "not connected" for gmail and github, so it is giving false negatives for connected accounts. H1 and
  H2 rewritten as false negatives, H5 as a real defect behind a working connection, H4 as blocked on his
  tap (Google identity verification, retry 04:45), and H9 added as the root cause: the catalog must
  agree with the connections page.
- 14 Dec 04:16 EET — his 04:15 pair recorded as G2 «قسم التعلم» and G3 «وضع الصوت», plus G4 for
  the Arabic voice quality he said gets its own discussion. All OPEN, none built tonight, all carrying
  the same dependency written into the item: one memory per account, and voice in and out that works.
  The three product ideas now read as one section, captured and not built.
- 14 Dec 06:05 EET — main reported three of them shipped and the file still said open. Updated with the
  lanes' evidence and my own: `/corner/` 200 (556,133 B, carries «الركن»), `/learn/` 200 (526,032 B,
  «قسم التعلم — سولينا»), and the function versions read at 06:05 — ai-router v332, telegram-webhook v62,
  skills-catalog v24, company v19, agent-task-scheduler v29, sentry-selftest v1. Added the proof ladder
  (L0-L3) and the behaviour checklist he asked for, because tests are not proof and his experience is
  the only L3 there is.
- 14 Dec 06:05 EET — found while checking the pipeline, and it matters more than the pages: the publish
  runs on `release/v1` are red. `ba7761a` succeeded at 02:39Z; the next three failed. The failing step
  is "Test SULY identity and Agent mode guidance" and the cause is five stale assertions in
  `supabase/functions/_shared/identity_context.test.mjs` that expect text the prompt no longer carries
  («زر «وكيل»», «إسلام محمد»). Code and test disagree; whichever is right, the gate stays red until one
  of them moves. Owner: chat skills and content, with the deploy lane for the run. A new run on 998a719
  started at 04:08Z while this was being written; the sweep now reports the branch's latest run as RED
  or GREEN so the morning report does not have to guess.
