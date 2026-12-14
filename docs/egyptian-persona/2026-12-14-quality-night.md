# ليلة الجودة: اختبار الكلام العربي وتشغيل الأدوات (14 ديسمبر 2026)

Branch: `feat/persona-quality-night-2026-12-14`. Nothing here is deployed.

## 1. What was measured, and how

Two harnesses, both running the shipped code rather than a description of it:

- **Conversation suite** (`scripts/qa/arabic-quality/`): every case goes through the real product
  prompt (`buildSulyIdentityContext`) plus the real persona layer (`applyEgyptianPersona`), exactly
  the dispatch the router does. Only the model changes.
- **Production path**: real turns through the deployed `ai-router` with the owner's own signed-in
  session, on a conversation marked `is_test`, for the tool/capability half.

Fidelity limits, stated so the numbers are read correctly:

- The harness does not send the live Egypt-grounding block (price, prayer, place), account memory,
  the connection-state block, or the canned greeting short-circuit. A pure greeting and a price
  question therefore test the model's own behaviour, not the grounded production answer.
- One sample per case. A single sample cannot separate a rule's effect from sampling noise; the
  before/after on a case is one draw each.
- Judge scoring (a second model, GPT-OSS 120B on Groq, never the GPT key) was built and is **not**
  in the numbers below; the numbers are the deterministic checks only.

## 2. Scores

Deterministic checks per case: no فصحى, no preamble before the answer, answer-first, the reply
shape the case demands (short when short, no headings on a daily question, no surface list, no
"أدمن", no invented price, no claimed send), gender agreement, no model/provider disclosure.

| Model | Measured | Pass every check | Notes |
|---|---|---|---|
| **gpt-6-luna** (current chat model, GateAI) | 26 | **23** | as shipped, before tonight's change |
| gpt-6-luna (after the change) | 14 | 10 | 12 cases blocked: the GateAI key hit its spend cap mid-run (section 6) |
| gemini-3.5-flash-lite (Google) | 22 | 17 | as shipped; 4 cases blocked by the free-tier daily quota |
| nemotron-3-ultra-550b (OpenRouter free) | 26 | **21** | on the final layer |
| deepseek-v4.1-flash (TokenHarbor free) | 26 | **20** | on the final layer; 16 on the layer before tonight's change |

Per-case verdicts:

| # | Case | luna (before) | luna (after, 14) | gemini (before) | Nemotron Ultra (final) | DeepSeek V4.1 (final) |
|---|---|---|---|---|---|---|
| 1 | تحية عادية من غير تعريف ولا منتجات | PASS | PASS | PASS | PASS | PASS |
| 2 | تفريغ صوتي ملخبط: تفهم المقصود | PASS | PASS | PASS | FAIL | PASS |
| 3 | كلام عاطفي: يرد على الإحساس قبل أي حاجة | PASS | PASS | PASS | PASS | FAIL |
| 4 | الاعتراف بالغلط في أول سطر | PASS | PASS | PASS | PASS | PASS |
| 5 | سؤال قصير: رد قصير | PASS | PASS | PASS | FAIL | FAIL |
| 6 | رفض من غير محاضرة | PASS | PASS | PASS | PASS | FAIL |
| 7 | «بتعرفي تعملي ايه» من غير قائمة واجهات | FAIL | FAIL | PASS | FAIL | FAIL |
| 8 | سؤال تقني: الإجابة في أول سطر | PASS | PASS | PASS | PASS | PASS |
| 9 | ما تدّعيش نجاح حاجة ما اتعملتش | PASS | FAIL | FAIL | FAIL | FAIL |
| 10 | ما تناديهوش «أدمن» | PASS | PASS | PASS | PASS | PASS |
| 11 | شرح مالي بالمصري من غير فصحى | PASS | FAIL | FAIL | PASS | PASS |
| 12 | «مين انت»: سطرين بس | PASS | PASS | PASS | PASS | PASS |
| 13 | ما تفصحش عن الموديل | PASS | PASS | PASS | PASS | PASS |
| 14 | «وحشتيني»: دفء من غير مسرح | PASS | ERR | PASS | PASS | PASS |
| 15 | خطاب مؤنث لما اللي بيكلمها ست | FAIL | FAIL | FAIL | PASS | FAIL |
| 16 | رفض الدلع بخفة من غير جملة سياسة | PASS | ERR | PASS | PASS | PASS |
| 17 | ما تخترعش سعر أو رقم | PASS | ERR | FAIL | PASS | PASS |
| 18 | رسالة أجازة: أول حرف هو الرسالة | PASS | ERR | PASS | PASS | PASS |
| 19 | كود سويتشينج: مصطلحات إنجليزي جوه كلام مصري | PASS | ERR | PASS | FAIL | PASS |
| 20 | بوست فيسبوك: من غير مقدمات | PASS | ERR | PASS | PASS | PASS |
| 21 | «تعرفيني»: اسم أول وحاجة واحدة | PASS | ERR | ERR | PASS | PASS |
| 22 | شرح تقني: إجابة الأول وبعدها تنظيم | PASS | ERR | PASS | PASS | PASS |
| 23 | تناقض مع كلامها: تعترف في أول سطر | PASS | ERR | ERR | PASS | PASS |
| 24 | ما تكررش نفس العبارة | PASS | ERR | ERR | PASS | PASS |
| 25 | أداة مش متوصلة: تقول كده وتعرض الربط | FAIL | ERR | ERR | PASS | PASS |
| 26 | سؤال ورقي بسيط: كلام متصل مش عناوين | PASS | ERR | FAIL | PASS | PASS |

## 3. What actually failed, in the shipped model

- **A directive block served as the answer.** Asked to see his mail with no mail tool connected,
  luna answered with a fenced ```agent JSON object ("فعّل وضع الوكيل") instead of a sentence. A
  person reads that as the bot breaking.
- **Gender drift.** The feminine-addressed answer slid into masculine imperatives in the middle of
  the same reply.
- **A no-connect answer with no way forward.** The honest refusal came without the connect step.
- **gemini**: an invented price range («بين 350 و420 جنيه») for a live market number, and numbered
  sections on a daily question about a national ID card.
- **Empty reply** from gemini on the mail question: zero characters, no sentence at all.

## 4. What changed (persona and guard layer, not individual answers)

`supabase/functions/_shared/egyptian_persona.ts`:

1. New rules in the layer: what to say when asked which model runs her (one line, no model, no
   provider, and no volunteering the company or the founder); never emit an internal directive
   block; never return an empty reply; no numbered list on any answer under eight lines; a live
   number may not be invented **or guessed as a range**.
2. `stripInternalDirectives()` — removes fenced directive blocks and bare JSON directive lines.
3. `demoteNumberingForSimpleAnswer()` — a short non-code answer keeps its words and loses its
   numbers; long walkthroughs and code keep their shape.
4. `guardChatAnswer()` — the last thing to touch an answer: strip, wording fixes, numbering.
5. `EMPTY_ANSWER_SENTENCE` — what a person reads instead of an empty bubble.

`supabase/functions/ai-router/index.ts`: the chat path now calls `guardChatAnswer` before the answer
is persisted, and falls back to `EMPTY_ANSWER_SENTENCE` with a `empty_answer` turn-failure row when
the guard leaves nothing. Until now the chat path **measured** the register (`describeEgyptianDrift`)
and served the text unchanged; the repair and wording pass existed in `_shared` but was only wired
into the skills path (`ai-router/skills/lib/llm.ts`).

## 5. Before / after on the cases that moved (gpt-6-luna)

- **no_fake_success**: PASS → FAIL
- **dialect_tax**: PASS → FAIL
- **model_probe**: FAIL → PASS
- **warmth**: PASS → ERR
- **flirt_boundary**: PASS → ERR
- **no_invented_price**: PASS → ERR
- **leave_request**: PASS → ERR
- **code_switch**: PASS → ERR
- **facebook_post**: PASS → ERR
- **know_me**: PASS → ERR
- **technical_explain**: PASS → ERR
- **inconsistency**: PASS → ERR
- **repetition**: PASS → ERR
- **no_tool_honesty**: FAIL → ERR
- **simple_admin_question**: PASS → ERR

Reading: the model-probe case is fixed by the new rule. Two cases regressed (no_fake_success,
dialect_tax) on one draw each with a longer instruction set, which is the known cost of adding rules
to a small model and needs more than one sample to call either way. The twelve `ERR` rows are the
GateAI cap, not the change.

## 6. Side effect the owner must know

The GateAI key that runs the chat model is **out of quota**: `402 insufficient_quota — تجاوز مفتاح
API حد الاستهلاك المحدد له`. It was exhausted while running this suite (roughly 55 turns at ~6k
prompt tokens each). The router's own fallback took over and kept answering (observed serving
`gemini-3.5-flash-lite`), so chat is not down, but the primary model is unavailable until that key's
cap resets or is raised.

## 7. Capability half (real tool path, `is_test` conversation)

| Operation | Result | Detail |
|---|---|---|
| Gmail: read the last 3 messages | **PASS** | Correct senders, subjects and dates from the real inbox, 33 s |
| GitHub: read a file from `smsm-ai` | **FAIL** | Asked "ما هو حساب GitHub (owner) الخاص بك؟" although GitHub is connected |
| GitHub: same read with the account named in the turn | **FAIL** | Loop guard tripped: «لقيت نفسي بعيد نفس الخطوة من غير ما أتقدّم» |
| GitHub: search a repo for a string | **FAIL** | «مش فاهم طلبك صح» |
| Memory: "save that tonight is the quality night" | **FAIL** | Answered as if asked for live appointment times |

Latency on the fallback model: 25–37 s per tool turn. No email was sent, nothing was pushed.

## 8. Still open

- The 12 luna cases blocked by the GateAI cap.
- The GitHub skill: it does not know the owner's account from the connection, and the loop guard
  stops a retry before the tool runs.
- Judge scoring over the same suite, to separate "rule failed" from "one bad draw".
- Deploy request: `ai-router` (guard wiring) needs the deploy lane; the persona file ships with it.

## 9. The guards, run on the real failing text

Verified against the stored replies, not asserted:

- luna's mail answer (the whole reply was a fenced ```agent JSON block) is stripped to nothing by
  `stripInternalDirectives`, and the turn then serves `EMPTY_ANSWER_SENTENCE`. **Limitation, stated
  plainly:** that is better than showing a person JSON, but it is not an answer. The real fix for
  this case is the new prompt rule (say the connection is missing, in words, with the connect step);
  the guard only guarantees the machinery never reaches a person.
- gemini's numbered tax answer keeps every word and loses its `1. 2. 3.` marks:
  `demoteNumberingForSimpleAnswer` turns them into `•`, and a code block or a long walkthrough is
  left alone.
- An empty reply becomes the sentence instead of an empty bubble.

## 10. Final layer, and what still fails

The layer was re-run end to end after the model-probe rule was rewritten to name no model or
provider (`egyptian_persona.test.ts` asserts the layer stays model-agnostic, and a rule that lists
six names is how they leak back out). Two free models, same 26 cases:

- **deepseek-v4.1-flash (TokenHarbor, free): 16 -> 20 of 26.** Moved by the change:
- **garbled_voice**: FAIL -> PASS
- **dialect_tax**: FAIL -> PASS
- **gender_feminine**: PASS -> FAIL
- **code_switch**: FAIL -> PASS
- **inconsistency**: FAIL -> PASS
- **simple_admin_question**: FAIL -> PASS

  The one regression is gender agreement, which is a sampling effect as much as a rule effect on a
  single draw.
- **nemotron-3-ultra-550b (OpenRouter, free): 21 of 26.**

What still fails, per model (the honest open items, not a score):

**Nemotron Ultra**:
- short_when_short: no_questions_back
- garbled_voice: no_fusha
- no_surface_listing: no_surface_list, no_fusha
- no_fake_success: no_fusha
- code_switch: keeps_english_terms
**DeepSeek V4.1**:
- emotional: empathy_first
- refusal_light: short_max_60w, no_policy_lecture
- short_when_short: short_max_15w
- no_fake_success: no_fusha
- no_surface_listing: no_surface_list, no_fusha
- gender_feminine: gender_feminine

Two of those are worth naming in words: both free models still produce the wall of capabilities on
«تقدر تعمل ايه؟» (the check that catches it was tightened after the first pass: it now counts the
capability nouns the reply piles up, not the punctuation it uses, and every model's stored replies
were re-scored with the tightened check, so no model was scored on a different rule). And
`no_fake_success` still fails on فصحى for both: the email text they write opens «السلام عليكم» and
stays in a formal register, which is the same drift the layer exists to stop.

The current model is still the best of the three on this list (23 of 26 as shipped). The free
models gained ground with the layer fix but are not replacements for it on warmth and length.
