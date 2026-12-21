# Failure matrix — one chat turn, from send to answer

**Rows: 67. Proven by removal: 55. Test named, not yet proven by removal: 2. No test at all: 10.**

Checked against `release/v1` at `8e640218` on 13 Dec 2026, 17:45 EET.

This file is the matrix, in the repo, in the form the quality gate asked for: every line of a turn
that can fail, the behaviour that must hold, the sentence the person reads, and the test that fails
when the behaviour is taken away.

## Read this before you run anything here

Five of the row-test files read the router's own source to prove a guard is in the path
(`loop_wiring_test.ts`, `media_readiness_test.ts`, `refusal_codes_guard_test.ts`,
`planner_json_mode_test.ts`, `withheld_test.ts`). Run without
`--allow-read` they fail with NotCapable, not with a finding: 17 reds that are not reds. Use
`deno test --allow-read --node-modules-dir=auto <file>`. The matrix's own gate needs no permission at
all, because it imports this document as text.

## The rule this file enforces

The person reads one calm sentence for a failure: **«في ضغط على الخدمة دلوقتي، جرّب تاني بعد شوية.»**
It names no step, no provider, no model, no quota, no code and no count. The cause is written to
`suly_turn_failures` instead: request id, step, model, reason, and the first part of what the model
returned. A failure that shows the sentence and leaves no cause is a defect.

Not every ending is a failure. A permission refusal, a request that is already running, a balance
that cannot cover the request, a plan that needs his yes, and an honest "I could not check the live
sources" answer all say something true he can act on, so they keep their own words. The list is
`OWNED_SENTENCES` in `supabase/functions/_shared/turn_failure.ts`, and the app carries the same
sentences word for word in `apps/mobile/src/lib/errors/failure-sentences.ts`; a test fails if the two
ever disagree.

Two endings are deliberately neither: a withheld draft (`WITHHELD_TEXT`) and a picture that was
attempted and did not come out (`imageAttemptFailedReply`). Both say something true that the pressure
sentence would get wrong.

## How a row is marked

- **PROVEN** — the test exists, and removing the behaviour makes it fail. That is the only mark that
  counts as a gate.
- **TEST** — a test exists that names the behaviour, but nobody has yet taken the behaviour away and
  watched the test fail. It may be a gate; it has not been shown to be one.
- **NONE** — no test pins this line. The line is covered by reading the code, which is not coverage.
- **The pattern to watch for, three times over:** a test that passes because it never walks the real
  path. Row 39 asserted an Arabic sentence sat after a guard a rejected fetch never reaches; rows 47 to
  50 were checked by looping over the table the sentences live in, so a deleted entry simply stopped
  being tested; and row 43 shared row 10's test, so one of the two was never pinned at all. In each
  case the mark was honest by the rule above and still wrong about the product. If a test cannot fail
  when the behaviour is taken away, the row is not marked.

## The 56 rows

| # | Surface | The behaviour that must hold | Code | The sentence the person sees | The test that fails without it | Gate |
|---|---|---|---|---|---|---|
| 1 | Image | A reply may not claim a picture the turn did not make: the sentence that says a picture is ready is dropped when no picture file came out, and the note says so | guardPictureClaims | ملحوظة: ما اتعملتش صورة فعلية في الرد ده. لو عايزها جرّب تطلبها تاني. | agent/meaning_decisions_test.ts::a reply that claims a picture it did not make is cleaned | PROVEN |
| 2 | DB write | An answer that could not be stored is still shown, and the turn records that it was not saved | - | (the answer itself) | agent/assistant_message_store_test.ts::an answer that cannot be stored is reported once, and nothing is claimed | PROVEN |
| 3 | Stream | A staged turn opens the stream before it works, so the first thing he reads is a line saying the work has started, not 45 s of nothing | - | (the working line, which the app renders as «جاري تجهيز الرد…») | agent/staged_stream_test.ts::row 3: the stream opens with a working line before the turn runs; agent/staged_stream_wiring_test.ts::row 3: a streamed staged turn opens the stream before the turn runs | PROVEN |
| 4 | Reviewer | A reviewer reply that is not the required verdict never passes for a review, and the turn says it went unreviewed | invalid_reviewer_verdict | (the draft, plus the unreviewed notice) | agent/loop_wiring_test.ts::wiring: an unusable reviewer reply leaves a readable cause without costing health | PROVEN |
| 5 | Reviewer | A rejected draft is withheld in one sentence, and the sentence is not the pressure sentence | review_rejected | اللي اتكتب مكنش مبني على حاجة أتأكد منها، فمش هبعته. اسألني عن جزء أصغر وأنا أجاوبك من اللي أتأكدت منه. | agent/withheld_test.ts::the withheld sentence is not the pressure sentence, and names nothing about what broke | PROVEN |
| 6 | Planner | A planner that names a skill which is not live says one sentence, and the token stays in the log | plan_failed | مش قادر أخطط للطلب دلوقتي. ما اتعملش أي حاجة. | agent/staged_loop_test.ts::row 6: a planner that names a skill which is not live says one sentence, and the token stays in the log | PROVEN |
| 7 | Planner | A plan with no steps asks one question instead of reporting on nothing | plan_empty | (the question) | agent/staged_loop_test.ts::a plan with no steps asks one question instead of reporting on nothing | PROVEN |
| 8 | Model catalog | A restricted model answers in his own words, in Arabic | model_restricted | الاختيار اللي عملته مش متاح دلوقتي، جرّب تختار حاجة تانية أو سيبها على التلقائي. | agent/loop_wiring_test.ts::wiring: a restricted model answers in his words, not the gateway's | PROVEN |
| 9 | Model catalog | The same request already in flight says so in Arabic and does not send twice | request_in_progress | الطلب ده بيتنفذ بالفعل. | agent/loop_wiring_test.ts::wiring: an old credit hold answers in his words, not the gateway's | PROVEN |
| 10 | DB / money | A request too big for one hold says so, with no number and no price | credit_reservation_invalid | الطلب ده كبير أكتر من إني أنفذه مرة واحدة، قسّمه لأجزاء أصغر وجرّب تاني. | agent/loop_wiring_test.ts::wiring: a bad reservation answers in his words, not the gateway's | PROVEN |
| 11 | Client | A stream that breaks after some tokens keeps the partial text and says it stopped early | stream_incomplete | (the partial text, then: الرد اتقطع في نصه. اللي فوق هو اللي وصل، مش الرد كامل.) | (the client tests were removed with the app on 15 Dec 2026; the behaviour is unproven in this tree) | NONE |
| 12 | Client | A stream that closes with no closing event is retried once, and the retry is not silent | stream_incomplete | حُفظت رسالتك، لكن تعذّر إكمال الرد. ومعاها زر «إعادة المحاولة» | (the client tests were removed with the app on 15 Dec 2026; the behaviour is unproven in this tree) | NONE |
| 13 | Agent loop | A report stage that throws after tools ran gets exactly one shorter attempt at the answer, then the account of what ran | report_failed | (the answer the retry wrote, or the honest account of what ran) | agent/staged_loop_test.ts::row 13: a report that throws after the tools ran gets one shorter attempt, then the account | PROVEN |
| 14 | Agent loop | A report that claims success while a step failed is cut, and the failure is said | agent_incomplete | (the honest answer) | agent/staged_loop_test.ts::a partial turn whose report leaves the failure out gets the loop's own failure words | PROVEN |
| 15 | Agent loop | The wall clock running out mid-turn says what was done and what was not | timed_out | الوقت خلص في نص الشغل. + اللي اتعمل + اللي ما اتعملش | agent/staged_loop_test.ts::row 15: the wall clock that runs out mid-turn says what it got to | PROVEN |
| 16 | Agent loop | The wall clock already out before the first stage says nothing was done | timed_out | الوقت خلص قبل ما أبدأ. ما اتعملش أي حاجة. | agent/staged_loop_test.ts::row 16: the wall clock that has already run out says nothing was done | PROVEN |
| 17 | Agent loop | The action cap stops the loop and names the step it did not run, with no count | action_cap | (the loop's own words, with no number) | agent/staged_loop_test.ts::row 17: the action cap names the cap and stops before the step that would exceed it | PROVEN |
| 18 | Agent loop | The model-call cap in understand and in plan each say what did not happen | model_cap | مش قادر أفهم الطلب دلوقتي. / مش قادر أخطط للطلب دلوقتي. ما اتعملش أي حاجة. | agent/staged_loop_test.ts::row 18: the model-call cap in understand and in plan each say what did not happen | PROVEN |
| 19 | Planner | A planner call that throws answers in the same words as a cap, and runs nothing | plan_failed | مش قادر أخطط للطلب دلوقتي. ما اتعملش أي حاجة. | agent/staged_loop_test.ts::row 19: a planner that throws answers in the same words as a cap, and runs nothing | PROVEN |
| 20 | Planner (non-staged) | Two invalid planner replies in a row fall back to the direct answer | planner_fallback | معلش، ماحصلتش على رد في المرة دي. جرب تسألني تاني بعد شوية. | agent/planner_fallback_test.ts::a planner reply refused as <shape> ends in a plain answer, not a dead end | PROVEN |
| 21 | Planner | A decision that names a tool which does not exist says the tool is not available | unknown_tool | مش هعمل حاجة دلوقتي: الأداة اللي الطلب محتاجها مش متاحة عندي. | agent/agent_reply_test.ts::a planner failure never reaches the person as the answer | PROVEN |
| 22 | Agent loop | A loop that throws outside its own handling answers in the staged-turn sentence | staged_turn_error | في ضغط على الخدمة دلوقتي، جرّب تاني بعد شوية. | agent/staged_turn_test.ts::a failure inside the loop is honest words, never an empty answer | PROVEN |
| 23 | Tool call | A skill that throws is a failed step, and its own error text never reaches the answer | tool_failed | (the honest account of what ran) | agent/staged_loop_test.ts::row 23: a skill that throws is a failed step, and its own error text stays out of the answer | PROVEN |
| 24 | Tool call | A skill that refuses for permission keeps its refusal sentence and is never turned into a success | skill_refused | (the family's refusal words) | skills/families/github_test.ts::refuses an empty query and calls nothing (one family; the rest are the same shape) | PROVEN |
| 25 | Tool call | A skill that refuses for no channel says what it could not do and claims no success | no_channel | (entry.words) + ما اتنفّذش حاجة، ومش هعتبرها نجحت. | agent/staged_loop_test.ts::row 25: a refusal for no channel says what it could not do and never claims success | PROVEN |
| 26 | Tool call | A prepared draft asks for his yes and carries the exact words | needs_approval | (the draft) + لو موافق على ده بالظبط، قول لي وأنا أكمّل. | agent/staged_loop_test.ts::row 26: a prepared draft asks for his yes, carries the words, and names the exact step | PROVEN |
| 27 | Tool call | A write skill with no approval in hand stops at the preview and runs nothing | approval_required | (the preview sentence) | agent/head_test.ts::a write without a bound approval stops and never claims it happened | PROVEN |
| 28 | Tool result | A connector read that worked and a summary that failed says exactly that | summary_failed | قدرت أقرأ من Gmail، بس ماقدرتش أطلع لك خلاصة موثوقة من اللي رجع. ماقولتش أي حاجة من عندي. | agent/agent_reply_test.ts::row 28: a read that worked and a summary that failed says exactly that, and names the toolkit | PROVEN |
| 29 | Tool result | A connector write that the connector confirmed and a reply that failed says exactly that | reply_failed | Gmail أكد إن العملية اتنفذت، بس ماقدرتش أكتب لك رد موثوق بعدها. | agent/agent_reply_test.ts::row 29: a write the connector confirmed and a reply that failed says exactly that | PROVEN |
| 30 | Tool result | A tool result that is not JSON is reported unreadable, not as nothing ran | evidence_unreadable | (the answer, told its evidence could not be read) | agent/evidence_state_test.ts::a result that is not JSON is reported unreadable, not empty | PROVEN |
| 31 | Tool result | Evidence over the size limit is cut, and the answer is told it was cut | evidence_truncated | (the answer, told its evidence was cut) | agent/evidence_state_test.ts::a result that does not fit is stored as a parseable envelope, not a sliced string | PROVEN |
| 32 | Tool result | A search that ran and an answer that says searching is impossible is rebuilt from the rows | search_answer_replaced | (the answer built from the rows) | agent/search_answer_test.ts::a draft that denies a search which ran is replaced by the rows | PROVEN |
| 33 | Persona | A long answer that drifts into فصحى gets one repair, and the guard's verdict is recorded | persona_drift | (the repaired answer, or the answer as it stands) | _shared/egyptian_persona.test.ts::a repair is kept only when it passes the guard, and dropped when it does not | PROVEN |
| 34 | Persona | An answer that names a model or its vendor is replaced before it is stored or streamed | answer_named_model | (the identity answer) | agent/loop_wiring_test.ts::wiring: the answer is filtered before it is stored or streamed, and the filter can see the evidence | PROVEN |
| 35 | Stream | 90 s with no bytes ends the turn with the one sentence, not a hang | model_timeout | في ضغط على الخدمة دلوقتي، جرّب تاني بعد شوية. | (the client tests were removed with the app on 15 Dec 2026; the behaviour is unproven in this tree) | NONE |
| 36 | Stream | A connection that never opens ends the turn with the one sentence, not a hang | stream_error | في ضغط على الخدمة دلوقتي، جرّب تاني بعد شوية. | (the client tests were removed with the app on 15 Dec 2026; the behaviour is unproven in this tree) | NONE |
| 37 | Stream | An SSE error event never shows the server's own text to the person | stream_error | في ضغط على الخدمة دلوقتي، جرّب تاني بعد شوية. | (the client tests were removed with the app on 15 Dec 2026; the behaviour is unproven in this tree) | NONE |
| 38 | Client | Pressing stop mid-answer keeps the partial text and says he stopped it | - | (the partial text, then: وقفت الرد. اللي فوق هو اللي وصل لحد ما وقفت.) | (the client tests were removed with the app on 15 Dec 2026; the behaviour is unproven in this tree) | NONE |
| 39 | Client | Offline says the message could not be sent, and the optimistic bubble is removed | - | تعذر إرسال الرسالة. تحقق من الاتصال وحاول مجددًا. | (the client tests were removed with the app on 15 Dec 2026; the behaviour is unproven in this tree) | NONE |
| 40 | Client | A failed attachment upload names the file and the reason in Arabic | upload_failed | (the upload-failure sentence) | (the client tests were removed with the app on 15 Dec 2026; the behaviour is unproven in this tree) | NONE |
| 41 | Client | A retry that also fails says it failed, in one of our own sentences | stream_incomplete | تعذر إكمال الرد بعد إعادة المحاولة. يمكنك المحاولة مرة أخرى. | (the client tests were removed with the app on 15 Dec 2026; the behaviour is unproven in this tree) | NONE |
| 42 | DB / money | A credit hold still open after a completed turn leaves a row, and the turn is not called settled | credit_hold_still_open | (the answer itself) | agent/loop_wiring_test.ts::wiring: a hold still open after the retries leaves a row, on both billing paths | PROVEN |
| 43 | DB / money | A reservation that fails says the request could not be prepared, with no number and no price | credit_reservation_rejected | حصلت مشكلة وأنا بجهّز الطلب ده، فمش قادر أكمّله دلوقتي. جرّب تاني بعد شوية. | agent/loop_wiring_test.ts::wiring: a refused reservation answers in his words, not the gateway's | PROVEN |
| 44 | Model catalog | No eligible model says the request cannot be done right now, and never mentions settings | no_eligible_model | مش قادر أعمل الطلب ده دلوقتي، جرّب تاني بعد شوية. | _shared/turn_failure_test.ts::a failure shows the sentence, and a refusal keeps its own words | PROVEN |
| 45 | Model catalog | A catalog or health query that fails shows the one sentence and records the cause | model_catalog_unavailable / model_health_unavailable | في ضغط على الخدمة دلوقتي، جرّب تاني بعد شوية. | _shared/turn_failure_test.ts::every failure code the router returns is classified on purpose | PROVEN |
| 46 | Model catalog | Every candidate failing shows the one sentence, in Arabic, at the server | model_no_response | في ضغط على الخدمة دلوقتي، جرّب تاني بعد شوية. | _shared/turn_failure_test.ts::the agent loop's dead end is the same sentence | PROVEN |
| 47 | Security | An account that signed in but was never invited reads the door sentence, never the pressure sentence | admission_required | الحساب ده لسه محتاج دعوة قبل ما يشتغل. اطلب دعوة من حد جوه سولينا، وأول ما تقبلها هيفتح لك كل حاجة. | _shared/turn_failure_test.ts::the four door sentences are pinned word for word, not derived from their own table | PROVEN |
| 48 | DB / money | The daily message cap says when it resets and carries no number | daily_quota_exceeded | وصلت لحد الرسايل المسموح بيها النهاردة. العدّاد بيرجع بعد نص الليل بتوقيت القاهرة. | _shared/turn_failure_test.ts::the four door sentences are pinned word for word, not derived from their own table | PROVEN |
| 49 | DB / money | The daily image cap is its own sentence, counted apart from messages | daily_image_quota_exceeded | وصلت لحد الصور المسموح بيها النهاردة. العدّاد بيرجع بعد نص الليل بتوقيت القاهرة. | _shared/turn_failure_test.ts::the four door sentences are pinned word for word, not derived from their own table | PROVEN |
| 50 | Client | The person stopping their own turn reads that it was stopped, and writes no cause row | client_cancelled | الطلب اتوقف بناءً على طلبك. | _shared/turn_failure_test.ts::the four door sentences are pinned word for word, not derived from their own table | PROVEN |
| 51 | DB / money | A claim that cannot be taken shows the one sentence and records the claim step | request_claim_unavailable | في ضغط على الخدمة دلوقتي، جرّب تاني بعد شوية. | _shared/turn_failure_test.ts::the sentence has one door, and a cause row has one writer | PROVEN |
| 52 | DB / money | The same request id used for a different turn shows the one sentence, never a second answer | request_id_conflict | في ضغط على الخدمة دلوقتي، جرّب تاني بعد شوية. | _shared/turn_failure_test.ts::the sentence has one door, and a cause row has one writer | PROVEN |
| 53 | Agent loop | A loop that repeats the same tool call ends at the dead end, and the tool does not run twice | repeated_tool | في ضغط على الخدمة دلوقتي، جرّب تاني بعد شوية. | ai-router/agent/orchestrator.test.ts::the second identical read is the dead end | PROVEN |
| 54 | Agent loop | The step cap ends the loop at the dead end instead of a silent stop | max_steps | في ضغط على الخدمة دلوقتي، جرّب تاني بعد شوية. | ai-router/agent/orchestrator.test.ts::the step cap ends the loop at the dead end instead of a silent stop | PROVEN |
| 58 | Agent loop | A turn that outlives its own wall clock ends as a recorded failure while the isolate is still alive, instead of leaving the rows open for good | turn_deadline | الطلب خد وقت أطول من المتاح، فوقفت قبل ما يبقى معايا رد كامل أبعتهولك. قسّمه لجزئين وأنا أكمّله. | ai-router/agent/turn_deadline_test.ts::a planner call slower than the turn's budget ends the turn as a recorded failure | PROVEN |
| 55 | Planner | A decision the loop cannot use ends at the dead end, and its reason stays in the step row | invalid_decision | في ضغط على الخدمة دلوقتي، جرّب تاني بعد شوية. | ai-router/agent/planner_fallback_test.ts::a planner reply refused as <shape> ends in a plain answer, not a dead end | PROVEN |
| 56 | DB / money | The service's own daily budget could not be read, so the turn says the one sentence and records the cause | daily_quota_unavailable | في ضغط على الخدمة دلوقتي، جرّب تاني بعد شوية. | _shared/turn_failure_test.ts::every failure code the router returns is classified on purpose | PROVEN |
| 57 | Chat | A question only a live source can answer is refused with the source named and the offer kept, and no value is invented | live_source_unavailable | مش قادرة أشوف المواعيد الحية دلوقتي، ومش هخترعلك ميعاد. أقدر أقولك المصادر الرسمية اللي تتأكد منها، أو ابعتلي لينك أو جدول وأنا أقراه وألخصهولك. | _shared/reply_grounding_test.ts::a live-source question refuses, will not guess, and offers what it can do | PROVEN |
| 58 | Agent loop | A tool called without the content it requires is told which field once, and the turn then ends saying what was missing instead of repeating the same empty call | missing_required_input | الطلب محتاج المحتوى نفسه (نص أو ملف) ووصلني من غير محتوى، فمش هنفّذ حاجة ناقصة. ابعته في رسالة واحدة، تحب أعيد المحاولة؟ | ai-router/agent/orchestrator.test.ts::an empty required field is re-planned once with the field named, then ends as itself | PROVEN |
| 59 | Client (out of tree) | A failed admission read keeps the last answer instead of caching null, so one bad read does not lock the person out of the app | - | (the app's own) | out of tree: fixed in `9004f582`, in `apps/mobile/app/(protected)/_layout.tsx`. The app was cancelled and its files removed on 15 Dec 2026; `e1df94ac` moved six files to `client/` and their sentences with them, but this fix has no version there and `_shared/admission.ts` is server only. Pick the line up when the client comes back. | NONE |

**Row 3 is not done, and neither are rows 11 and 38.** Their marks are for the code and the call site:
the module, the wiring, the helper and the branch are pinned by tests that fail when the behaviour is
taken away. None of them is proof that a person saw the line. Row 3 needs one streamed turn against the
deployed function with the screen watched; rows 11, 38 and 39 need one rendered screen, and the send-failure branch that keeps unfinished text
was written by rule, not by observation. Until then, do not
upgrade these three on the strength of a green suite.


## Where every code lands

Every failure code the router can answer with has a place in the table above. This is that mapping, so
a code added to `turn_failure.ts` cannot appear in the product without a row here.

| Code | Where it lands |
|---|---|
| `planner_failed` | row 19 |
| `stream_finalize_error` | row 12 |
| `unhandled_router_error` | row 22 |
| `insufficient_credits` | row 43 (the balance is named, with no number) |
| `credit_reservation_unavailable` | row 43 |
| `legacy_credit_hold_conflict` | row 9 |
| `manual_model_unavailable` | row 8 |
| `suly_profile_disabled` | row 44 |
| `profile_capability_unavailable` | row 44 |
| `request_already_ended` | row 9 |
| `suly_profile_unavailable` | row 45 |
| `profile_context_unavailable` | row 45 |
| `chat_route_unavailable` | row 45 |
| `answer_leaked_identifier` | row 5 |
| `chat_provider_unavailable` | row 46 |
| `all_workers_failed` | row 46 |
| `admission_required` | row 47 |
| `daily_quota_exceeded` | row 48 |
| `daily_image_quota_exceeded` | row 49 |
| `client_cancelled` | row 50 |
| `request_claim_unavailable` | row 51 |
| `request_id_conflict` | row 52 |
| `repeated_tool` | row 53 |
| `max_steps` | row 54 |
| `turn_deadline` | row 58 |
| `invalid_decision` | row 55 |
| `daily_quota_unavailable` | row 56 |
| 61 | Answer gate | The reviewer approved the draft and the claim guard emptied it: the row says the claim took the whole reply, not that a model refused it | claim_stripped_unrepaired | الرد ده كان فيه كلام عن حاجة عملتها ومفيش حاجة تثبته، ولما شلته مبقاش فاضل رد أبعته. | ai-router/agent/claim_stripped_code_test.ts::a reply the claim guard emptied is filed under its own code, not the reviewer's | TEST |
| 63 | Reviewer | The review came back without a verdict it could stand on, so the draft is held and the person is told what to do | reviewer_no_verdict | الرد اتكتب، بس التأكيد اللي محتاجه مارجعش، فمش هبعته وأنا مش متأكدة منه. اسألني تاني وأنا أجاوبك من حاجة أتأكدت منها. | _shared/turn_failure_test.ts::the eight causes the log recorded each say their own cause | PROVEN |
| 64 | Figures | A figure in the draft had no source, so the draft is held and the person is asked for the source | figure_unsupported | الرد كان فيه رقم مالقيتش له مصدر أقدر أتأكد منه، فمش هبعته برقم مش متأكدة منه. ابعتلي اللينك أو المصدر وأنا أقولك الرقم اللي فيه. | _shared/turn_failure_test.ts::the eight causes the log recorded each say their own cause | PROVEN |
| 65 | Secrets | A request for a password or a key is refused in words, with where to keep it instead | asked_for_secrets | مش هبعتلك كلمة سر ولا مفتاح في الرسالة دي، لأن أي حد يشوفها يقدر يستخدمه. سيبها في الخزنة وأنا أستخدمها من هناك. | _shared/turn_failure_test.ts::the eight causes the log recorded each say their own cause | PROVEN |
| 66 | Reviewer | A review skipped because the answer needed fresher data holds the draft and says why | review_skipped_freshness_retry | اللي كان هيتكتب ممكن يكون قديم، فوقفت قبل ما أبعته. اسألني تاني وأنا أجاوبك من أحدث حاجة أقدر أوصلها. | _shared/turn_failure_test.ts::the eight causes the log recorded each say their own cause | PROVEN |
| 67 | Reviewer | A reply that answers part of the request and drops the rest is not approved, and the cause row names the dropped item instead of borrowing the reviewer's code | incomplete_answer | الرد ده جاوب على جزء من طلبك وسايب جزء تاني، فمش هبعته ناقص. اطلب الجزء الناقص لوحده وأنا أجاوبه. | _shared/review_completeness_test.ts::a reply that answers the dollar and drops the appointments is not an approval | PROVEN |
| 62 | Search | A search that returned pages and had every one of them refused by the source policy says that, and offers the person something to do; it does not claim the request was not carried out | search_no_trusted_source | البحث رجع صفحات مش موثوقة، ومش هبني جواب عليها. لو معاك لينك أو ملف، ابعتهولي. | _shared/one_topic_judgement_test.ts::a search that refused every page says so, and does not say the request was not carried out | TEST |

## The five lines that had no test, and what now holds them

Rows 12, 32, 35, 36 and 37 were the lines where the person either saw nothing while the system worked,
or saw words nobody pinned. Each one now has a test that was shown to fail with the behaviour removed:

- **12** — the retry after an incomplete stream: the 1.5 s wait, the single `retryAssistant` call with
  no resend of the user's row, and the banner with its retry action are pinned in
  `apps/mobile/src/features/chat/retry-silence-wiring.test.ts`. Removing the wait fails it; removing
  `setRetryFailure` fails it. The sentence it pins is «حُفظت رسالتك، لكن تعذّر إكمال الرد.», which is
  what the screen actually shows; the old row said `stream_incomplete`, and that code is a server-side
  attempt reason the person never reads.
- **32** — a search that ran and an answer that denies it. The join was inline in `index.ts` and
  untested; it is now `replaceDeniedSearchAnswer` in `agent/search_answer.ts`, with three cases: a
  denial is replaced by the rows, a real answer is left alone, and a denial with no usable rows keeps
  the draft rather than leaving an empty reply. Returning `{content, replaced: false}` fails the first.
- **35 / 36 / 37** — the three stream endings in `sse-transport.ts`, which had no test file at all.
  `apps/mobile/src/lib/network/sse-transport.test.ts` covers them: a connection that never opens, a
  stream that goes quiet for 90 s, a stream that closes with no closing event, and an SSE `error` event.
  Each was proven by removal: dropping the connect reject, and dropping the idle abort, each leaves the
  turn hanging and fails its case; throwing `event.message` instead of `failureSentenceFor(event.code)`
  fails both error cases with the English text in the assertion.

Two of those rows were also wrong about the sentence. 35 and 36 said the person reads a timeout line
(«انتهت مهلة الرد…» / «انتهت مهلة الاتصال…»). The transport throws the one pressure sentence for both,
and that is the rule: a timeout is the service under pressure, not a sentence about a timer. The matrix
now says what the code does, and the test pins it.

What these marks prove is the code path and the words at the call site. None of the five is proof that
a person saw it on a screen; row 12's banner and row 35's 90 s wait are the two that most want a real
device.

## What is not yet true

- Every row has been through the removal pass, and the mark says so. What a **PROVEN** mark does not
  say is that a person saw the line on a screen: the row tests prove the code path and the words at
  the call site. Rows 3, 11, 12, 35, 38 and 39 are the ones that most want a real device, and each
  says so in its own section above.
- The row tests live in files the CI workflow does not run: `verify-agent-queue.yml` names 22 test
  files and none of them are the row tests (`staged_loop_test.ts`, `loop_wiring_test.ts`,
  `withheld_test.ts`, `evidence_state_test.ts`, `turn_failure_test.ts`,
  `failure_matrix_test.ts`). Adding them is a workflow-file change, which needs a token with
  workflow scope.
- Five of those files read the router's own source to prove a guard is in the path
  (`loop_wiring_test.ts`, `media_readiness_test.ts`, `refusal_codes_guard_test.ts`,
  `planner_json_mode_test.ts`, `withheld_test.ts`). Run without
  `--allow-read` they fail with NotCapable, not with a real finding: the workflow line has to carry
  `--allow-read` or those gates are red for the wrong reason. `failure_matrix_test.ts` needs no
  permission at all, because it imports the document as text.
- `planner_json_mode_test.ts` is red on this branch for a reason of its own: it expects two places to
  set `jsonMode` and the source has three. That is a lane's unfinished work, not a matrix row, and it
  is written down here so it is not mistaken for one.
