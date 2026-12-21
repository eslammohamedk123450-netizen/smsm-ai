// supabase/functions/_shared/turn_failure_test.ts
//
// The rule this file guards: the person reads one calm sentence, and the cause is written down.
// Run with: deno test --allow-all --node-modules-dir=auto supabase/functions/_shared/turn_failure_test.ts

import { assertEquals, assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { FAILURE_SENTENCES, OWNED_CODES, OWNED_SENTENCES, PRESSURE_ANSWER, PRESSURE_CODES, failureSentenceFor, redactForLog, sentenceForCode, showsPressure, turnFailureRow } from "./turn_failure.ts";
import { hasRetryAdvice } from "./retry_advice.ts";
import { STAGED_TURN_ERROR } from "../ai-router/agent/staged_flag.ts";

const ROUTER = new URL("../ai-router/index.ts", import.meta.url);
const ORCHESTRATOR = new URL("../ai-router/agent/orchestrator.ts", import.meta.url);
// The sentence table the app used to carry, moved here when the app was removed on 15 Dec 2026.
// The test used to read it off disk from apps/mobile; the table is the thing that must not drift, so
// it lives beside the test now. The server's copy is the source of truth: supabase/functions/_shared/
// turn_failure.ts. If the two disagree, this file fails.
//
// The generic sentence lost its retry question here in the same change that removed it from the
// server's sixteen floors: the app is gone from this repo, so this table is the frozen copy, and a
// frozen copy that kept «تحب أعيد المحاولة؟» would be the drift this test exists to catch.
const CLIENT_GENERIC_FAILURE_SENTENCE = "الطلب ما اتنفذش، ومش هديك جواب مش متأكد منه.";

const CLIENT_FAILURE_SENTENCES: Readonly<Record<string, string>> = {
  // A question that needed a live source and had none: says what she cannot do, refuses to guess, and
  // offers only what is true today. Kept in step with the server's LIVE_SOURCE_ANSWER.
  live_source_unavailable: "مش قادرة أشوف المواعيد الحية دلوقتي، ومش هخترعلك ميعاد. أقدر أقولك المصادر الرسمية اللي تتأكد منها، أو ابعتلي لينك أو جدول وأنا أقراه وألخصهولك.",
  insufficient_credits: "رصيدك مش كافي للطلب ده.",
  credit_reservation_rejected: "حصلت مشكلة وأنا بجهّز الطلب ده، فمقدرتش أكمّله دلوقتي. جرّب تاني بعد شوية.",
  credit_reservation_unavailable: "حصلت مشكلة وأنا بجهّز الطلب ده، فمقدرتش أكمّله دلوقتي. جرّب تاني بعد شوية.",
  credit_reservation_invalid: "الطلب ده كبير أكتر من إني أنفذه مرة واحدة، قسّمه لأجزاء أصغر وجرّب تاني.",
  legacy_credit_hold_conflict: "الطلب ده بيتنفذ بالفعل.",
  model_restricted: "الاختيار اللي عملته مش متاح دلوقتي، جرّب تختار حاجة تانية أو سيبها على التلقائي.",
  no_eligible_model: "مقدرتش أعمل الطلب ده دلوقتي، جرّب تاني بعد شوية.",
  manual_model_unavailable: "الاختيار اللي عملته مش متاح دلوقتي، جرّب تختار حاجة تانية أو سيبها على التلقائي.",
  suly_profile_disabled: "المستوى اللي اخترته مش مفعّل دلوقتي، اختار مستوى تاني.",
  profile_capability_unavailable: "المستوى اللي عندك مش شامل الحاجة دي، اختار مستوى أعلى أو غيّر طلبك.",
  request_in_progress: "الطلب ده بيتنفذ بالفعل.",
  request_already_ended: "الطلب ده خلص خلاص، ابعت طلب جديد.",
  // An account that signed in with Google but was never invited is not a failure of the service: it
  // is a door that has not been opened yet, and the sentence says how it opens.
  admission_required: "الحساب ده لسه محتاج دعوة قبل ما يشتغل. اطلب دعوة من حد جوه سولينا، وأول ما تقبلها هيفتح لك كل حاجة.",
  // The free-launch cap. It names the reset and no number: the number is a setting the owner changes
  // without a rebuild, so a sentence that carried it would go stale the day he changes it.
  daily_quota_exceeded: "وصلت لحد الرسايل المسموح بيها النهاردة. العدّاد بيرجع بعد نص الليل بتوقيت القاهرة.",
  // The same cap, counted apart because a picture costs what fifty messages do not.
  daily_image_quota_exceeded: "وصلت لحد الصور المسموح بيها النهاردة. العدّاد بيرجع بعد نص الليل بتوقيت القاهرة.",
  // A person stopping their own turn is not a failure of the service, so it never reads the sentence
  // and writes no cause row: there is nothing to record about a turn somebody chose to end. It used to
  // be an exception inside the failure path, which is how it ended up one edit away from telling
  // someone the server was under pressure because they pressed stop. It is a code with its own words
  // now, in the same table as the other honest endings.
  client_cancelled: "الطلب اتوقف بناءً على طلبك.",
  // 21 Dec: the client file went with the app, so this map is the record of what it carried. These
  // eight are new on the server and mirrored here word for word.
  search_no_trusted_source:
    "دوّرت على الحاجة دي ومالقيتش مصدر أقدر أثق فيه، فمش هقولك رقم من دماغي. ابعتلي لينك أو اسألني عن حاجة تانية.",
  review_rejected:
    "اللي اتكتب مكنش مبني على حاجة أتأكد منها، فمش هبعته. اسألني عن جزء أصغر وأنا أجاوبك من اللي أتأكدت منه.",
  reviewer_no_verdict:
    "الرد اتكتب، بس التأكيد اللي محتاجه مارجعش، فمش هبعته وأنا مش متأكدة منه. اسألني تاني وأنا أجاوبك من حاجة أتأكدت منها.",
  figure_unsupported:
    "الرد كان فيه رقم مالقيتش له مصدر أقدر أتأكد منه، فمش هبعته برقم مش متأكدة منه. ابعتلي اللينك أو المصدر وأنا أقولك الرقم اللي فيه.",
  turn_deadline:
    "الطلب خد وقت أطول من المتاح، فوقفت قبل ما يبقى معايا رد كامل أبعتهولك. قسّمه لجزئين وأنا أكمّله.",
  asked_for_secrets:
    "مش هبعتلك كلمة سر ولا مفتاح في الرسالة دي، لأن أي حد يشوفها يقدر يستخدمه. سيبها في الخزنة وأنا أستخدمها من هناك.",
  review_skipped_freshness_retry:
    "اللي كان هيتكتب ممكن يكون قديم، فوقفت قبل ما أبعته. اسألني تاني وأنا أجاوبك من أحدث حاجة أقدر أوصلها.",
};

Deno.test("the sentence names nothing about what broke", () => {
  // No count, no code, no status, no model, no provider, no step name.
  assert(!/\d/.test(PRESSURE_ANSWER), "the sentence carries a number");
  for (const word of ["rate", "limit", "quota", "timeout", "token", "model", "provider", "planner", "error", "code", "500", "429"]) {
    assert(!PRESSURE_ANSWER.toLowerCase().includes(word), `the sentence names ${word}`);
  }
  // It never promises a time or a fix, and never says the person's connection is the problem.
  for (const word of ["دقيقة", "ثانية", "ساعة", "هصلح", "هيتصلح", "النت", "اتصالك", "الإنترنت", "شبكتك"]) {
    assert(!PRESSURE_ANSWER.includes(word), `the sentence promises or blames: ${word}`);
  }
  assert(PRESSURE_ANSWER.length > 10 && PRESSURE_ANSWER.length < 90, "the sentence is the wrong size for a chat bubble");
});

Deno.test("a failure shows the sentence, and a refusal keeps its own words", () => {
  for (const code of PRESSURE_CODES) assertEquals(showsPressure(code), true, `${code} should show the sentence`);
  for (const code of OWNED_CODES) assertEquals(showsPressure(code), false, `${code} should keep its own words`);
  // One code, one decision: a code cannot both speak for itself and show the sentence. The second
  // table counts too - `turn_deadline` was in PRESSURE_CODES with a sentence in FAILURE_SENTENCES, and
  // that is how a cause came to say one thing on one door and another on the other.
  const both = [...PRESSURE_CODES].filter((code) => OWNED_CODES.has(code) || code in FAILURE_SENTENCES);
  assertEquals(both, [], "these codes are in the pressure list and have a sentence of their own");
  // And the list cannot disagree with the resolver: a code in it must resolve to the one sentence.
  const lying = [...PRESSURE_CODES].filter((code) => sentenceForCode(code) !== PRESSURE_ANSWER);
  assertEquals(lying, [], "these codes are listed as showing the sentence and say something else");
  // A code nobody mapped is a failure: it falls back to the sentence, never to English or raw text.
  assertEquals(showsPressure("something_new"), true);
  assertEquals(showsPressure(""), false);
  assertEquals(showsPressure(null), false);
});

// Rows 47 to 50 of the matrix: four sentences a person reaches by a route that is not a failure of
// the service. They were only ever checked by iterating the table they live in, which cannot catch a
// deleted entry: remove one and the loop simply stops testing it. Pinned word for word instead.
Deno.test("the four door sentences are pinned word for word, not derived from their own table", () => {
  const expected: Record<string, string> = {
    admission_required: "الحساب ده لسه محتاج دعوة قبل ما يشتغل. اطلب دعوة من حد جوه سولينا، وأول ما تقبلها هيفتح لك كل حاجة.",
    daily_quota_exceeded: "وصلت لحد الرسايل المسموح بيها النهاردة. العدّاد بيرجع بعد نص الليل بتوقيت القاهرة.",
    daily_image_quota_exceeded: "وصلت لحد الصور المسموح بيها النهاردة. العدّاد بيرجع بعد نص الليل بتوقيت القاهرة.",
    client_cancelled: "الطلب اتوقف بناءً على طلبك.",
  };
  for (const [code, sentence] of Object.entries(expected)) {
    assertEquals(sentenceForCode(code), sentence, `${code} no longer says its own sentence`);
    assertEquals(showsPressure(code), false, `${code} fell back to the pressure sentence`);
  }
});

Deno.test("no refusal sentence names a provider, a quota, a price or a count", () => {
  for (const [code, sentence] of Object.entries(OWNED_SENTENCES)) {
    assert(!/[0-9]/.test(sentence), `${code} carries a number`);
    assert(!/[A-Za-z]/.test(sentence), `${code} carries Latin letters`);
    for (const word of ["openai", "anthropic", "google", "gemini", "gpt", "claude", "token", "credit", "quota", "سعر"]) {
      assert(!sentence.toLowerCase().includes(word), `${code} names ${word}`);
    }
  }
});

Deno.test("every failure code the router returns is classified on purpose", async () => {
  const source = await Deno.readTextFile(ROUTER);
  const codes = new Set<string>();
  for (const match of source.matchAll(/failedResponse\([^;]*?\)\s*,\s*"([a-z_]+)"\s*\)/gs)) codes.add(match[1]);
  for (const match of source.matchAll(/finishAiRequest\(\s*"failed"[^;]*?"([a-z_]+)"\s*\)/gs)) codes.add(match[1]);
  assert(codes.size >= 10, `only ${codes.size} failure codes found; the scan is wrong, not the code`);
  // A cause is classified when it has words of its own or is listed as showing the one sentence. Both
  // tables count: a sentence in FAILURE_SENTENCES is what the person reads for that code.
  const known = new Set([...PRESSURE_CODES, ...OWNED_CODES, ...Object.keys(FAILURE_SENTENCES)]);
  const unclassified = [...codes].filter((code) => !known.has(code));
  assertEquals(unclassified, [], "these failures have no decision behind them");

  // The agent loop's failure reasons travel to the person as codes, without passing a literal in the
  // router, so the scan above cannot see them. `repeated_tool` was outside both lists while two turns
  // showed the sentence for it: the person read it, and every count taken from the list said they did
  // not. A reason the loop can end on has to be classified in the same table that decides what the
  // person reads, or the list stops being the answer to what happened.
  const loop = await Deno.readTextFile(ORCHESTRATOR);
  const reasons = new Set<string>();
  for (const match of loop.matchAll(/status:\s*"failed";\s*reason:\s*([^;]+);/g)) {
    for (const literal of match[1].matchAll(/"([a-z_]+)"/g)) reasons.add(literal[1]);
  }
  assert(reasons.size >= 3, `only ${reasons.size} loop reasons found; the scan is wrong, not the code`);
  const loopUnclassified = [...reasons].filter((code) => !known.has(code));
  assertEquals(loopUnclassified, [], "the loop can end on these and nobody decided what the person reads");
});

Deno.test("a cancel is the person's own ending, not the service's failure", () => {
  // Someone who stops their own turn must never read that the service is under pressure, and there is
  // nothing to record about a turn they chose to end.
  assertEquals(showsPressure("client_cancelled"), false);
  assertEquals(OWNED_SENTENCES.client_cancelled, "الطلب اتوقف بناءً على طلبك.");
  assertEquals(PRESSURE_CODES.has("client_cancelled"), false);
});

Deno.test("the staged turn's failure words say what happened and stop", () => {
  // It used to be the same generic sentence. Now it says what happened to that turn: the reply was cut
  // off, so no half answer goes out - and it stops there. A floor is a sentence we wrote in her place,
  // and the retry question on the end of every one of them is the tail a person can feel.
  assert(STAGED_TURN_ERROR.includes("اتقطع"), STAGED_TURN_ERROR);
  assert(!STAGED_TURN_ERROR.includes("تحب"), STAGED_TURN_ERROR);
  assert(!STAGED_TURN_ERROR.includes("في ضغط على الخدمة"), STAGED_TURN_ERROR);
});

Deno.test("the agent loop's dead end is the same sentence", async () => {
  const reply = await import("../ai-router/agent/agent_reply.ts");
  assertEquals(reply.PLAIN_DEAD_END, PRESSURE_ANSWER);
  const source = await Deno.readTextFile(new URL("../ai-router/agent/agent_reply.ts", import.meta.url));
  assert(!source.includes("ماحصلتش على رد في المرة دي"), "a second dead-end sentence came back");
  assert(!source.includes("الأداة اللي الطلب محتاجها مش متاحة عندي"), "an unknown tool still speaks for itself");
});

Deno.test("the sentences the client carried are the server's, word for word", () => {
  assertEquals(CLIENT_GENERIC_FAILURE_SENTENCE, PRESSURE_ANSWER, "the client carried a different generic sentence from the server");
  for (const [code, sentence] of Object.entries(OWNED_SENTENCES)) {
    assertEquals(CLIENT_FAILURE_SENTENCES[code], sentence, `the client carried a different sentence for ${code}`);
  }
});

Deno.test("the kept client transport never shows the server's error text", async () => {
  const transport = await Deno.readTextFile(new URL("../../../client/sse-transport.ts", import.meta.url));
  // The code decides the sentence. Reading payload.error is how English reached the owner before.
  assert(!/payload\??\.error/.test(transport), "the transport reads the server's error text");
  assert(!/HTTP \$\{status\}/.test(transport), "the transport still prints a status code to the person");
  assert(transport.includes("failureSentenceFor(code)"), "the transport does not map the code to a sentence");
});

Deno.test("the old failure sentences are gone from the router", async () => {
  // Each of these was a failure that spoke for itself: a model name, a step, a route, a status, or
  // English inside an Arabic screen. None of them may come back.
  const source = await Deno.readTextFile(ROUTER);
  for (const old of [
    "No eligible free_race or paid_fallback model returned a response.",
    "The selected model did not return a response.",
    "The selected model stream was interrupted.",
    "Internal ai-router error.",
    "The compound request could not be completed because every task part failed.",
    "تعذر اعتماد النتيجة بعد المراجعة المستقلة؛ لم أقدّم إجابة غير موثوقة. أعد المحاولة بطلب أوضح.",
    "تعذر الحصول على قرار تخطيط صالح من النماذج المتاحة بعد محاولتين",
    "لم أنفذ أي إجراء: الأداة المطلوبة غير متاحة أو غير مسجلة بأمان بعد.",
    "This model is temporarily restricted pending administrator review.",
    "Estimated credit reservation exceeds the configured safety limit.",
    "Could not reserve credits for this request.",
    "Insufficient credits.",
    "Credit reservation was rejected.",
    "Model not found or disabled.",
    "لا يوجد نموذج مفعّل بقدرات",
    "فعّل القدرة المناسبة من إعدادات النموذج ثم أعد المحاولة.",
  ]) {
    assert(!source.includes(old), `a failure still speaks for itself: ${old}`);
  }
});

Deno.test("no failure answer carries a count, a code or a route next to the sentence", async () => {
  const source = await Deno.readTextFile(ROUTER);
  for (const match of source.matchAll(/jsonResponse\(\{([\s\S]{0,400}?)PRESSURE_ANSWER([\s\S]{0,400}?)\}/g)) {
    const body = `${match[1]}PRESSURE_ANSWER${match[2]}`;
    for (const leak of ["failed_parts", "completed_parts", "route:", "balance", "required", "restriction_reason"]) {
      assert(!body.includes(leak), `a failure answer still carries ${leak}`);
    }
  }
});

Deno.test("the bot says the same sentence as the app for the same failure", async () => {
  const { copy } = await import("../telegram-webhook/copy.ts");
  // The failures with nothing to distinguish them read the one sentence, on every surface.
  assertEquals(copy.failure.model(), PRESSURE_ANSWER);
  assertEquals(copy.failure.network(), PRESSURE_ANSWER);
  assertEquals(copy.failure.unknown(), PRESSURE_ANSWER);
  assertEquals(copy.failure.maintenance(), PRESSURE_ANSWER);
  assertEquals(copy.failure.busy(), OWNED_SENTENCES.request_in_progress);
  // The channel's own next step is allowed to differ, and it still has to be Arabic with no number.
  for (const line of [copy.failure.auth(), copy.failure.account(), copy.failure.conversation(), copy.failure.too_long()]) {
    assert(line.trim().length > 0);
    // A slash command is the channel's own vocabulary (/new, /unlink), not English prose.
    assert(!/[A-Za-z]/.test(line.replace(/\/[a-z_]+/gi, "")), `a bot line is not Arabic: ${line}`);
    assert(!/[0-9]/.test(line), `a bot line carries a number: ${line}`);
  }
});

Deno.test("the bot reads the router's code instead of guessing from the status", async () => {
  const agent = await Deno.readTextFile(new URL("../telegram-webhook/agent.ts", import.meta.url));
  assert(agent.includes("payload.code"), "the bot ignores the code the router sends");
  assert(agent.includes("routerCode"), "the bot does not carry the router's code to the reply");
  const handler = await Deno.readTextFile(new URL("../telegram-webhook/handler.ts", import.meta.url));
  assert(handler.includes("result.routerCode"), "the handler does not prefer the router's code");
  const { copy } = await import("../telegram-webhook/copy.ts");
  assertEquals(copy.failureForRouterCode("no_eligible_model"), OWNED_SENTENCES.no_eligible_model);
  assertEquals(copy.failureForRouterCode("something_new"), PRESSURE_ANSWER);
});

Deno.test("the cause row identifies the failure without reproducing it", () => {
  const row = turnFailureRow({
    requestId: "req-123",
    step: "serve",
    modelIdentifier: "openai/gpt-4o-mini",
    reason: "model_no_response",
    detail: "429 rate limited after 3 attempts",
    rawExcerpt: "Sure! Here is the answer you asked for, but it is cut off at the end of the",
  });
  assertEquals(row.request_id, "req-123");
  assertEquals(row.step, "serve");
  assertEquals(row.model_identifier, "openai/gpt-4o-mini");
  assertEquals(row.reason, "model_no_response");
  assertEquals(row.detail, "429 rate limited after 3 attempts");
  assert(row.raw_excerpt?.startsWith("Sure! Here is the answer"), "the model's own words were not kept");
});

Deno.test("a cause row never carries a credential or a link", () => {
  const row = turnFailureRow({
    requestId: "req-9",
    step: "act",
    reason: "stream_error",
    detail: "fetch https://api.example.com/v1/chat failed with Bearer abc123 and api_key=sk-abcdefghijklmnopqrstuvwxyz",
    rawExcerpt: "token: sb_abcdefghijklmnopqrstuvwxyz0123456789",
  });
  const written = JSON.stringify(row);
  for (const secret of ["abc123", "api.example.com", "sk-abcdefghijklmnopqrstuvwxyz", "sb_abcdefghijklmnopqrstuvwxyz0123456789"]) {
    assert(!written.includes(secret), `the cause row leaked ${secret}`);
  }
  assert(written.includes("[redacted]") || written.includes("[credential-redacted]") || written.includes("[url-redacted]"));
});

Deno.test("long output is cut, never dumped", () => {
  const row = turnFailureRow({
    requestId: "r",
    step: "report",
    reason: "review_rejected",
    detail: "x".repeat(5000),
    rawExcerpt: "y".repeat(5000),
  });
  assertEquals(row.detail?.length, 300);
  assertEquals(row.raw_excerpt?.length, 400);
  assertEquals(redactForLog("", 300), null);
});

Deno.test("the cause row uses the table's own column names", async () => {
  // The row was built with error_summary and error_detail, which the table does not have, and the
  // insert was refused for a missing NOT NULL reason while only a console line said so: the table
  // stayed empty through every withheld turn. This test reads the migration and fails on any drift.
  const sql = await Deno.readTextFile(new URL("../../migrations/20261210120000_turn_failures.sql", import.meta.url));
  const table = sql.slice(sql.indexOf("create table if not exists public.suly_turn_failures"), sql.indexOf(");", sql.indexOf("create table if not exists public.suly_turn_failures")));
  const columns = table.split("\n")
    .map((line) => line.trim())
    .filter((line) => /^[a-z_]+\s+(uuid|text|timestamptz)/.test(line))
    .map((line) => line.split(/\s+/)[0]);
  assert(columns.length >= 8, `the migration did not parse: ${columns.join(",")}`);
  const required = table.split("\n")
    .map((line) => line.trim())
    .filter((line) => /^[a-z_]+\s+(uuid|text|timestamptz)/.test(line) && line.includes("not null") && !line.includes("default"))
    .map((line) => line.split(/\s+/)[0]);
  const row = turnFailureRow({ requestId: "r", step: "verify", reason: "figure_unsupported", detail: "d", rawExcerpt: "x" });
  const written = new Set(Object.keys(row).concat(["user_id", "conversation_id"]));
  for (const key of written) {
    assert(columns.includes(key), `the row writes ${key}, which the table does not have`);
  }
  for (const column of required) {
    assert(written.has(column), `the table requires ${column} and the row does not write it`);
  }
});

Deno.test("every cause row names a model, and says so when there truly was none", () => {
  // The rule asks for a step, a model and a reason on every row. On Dec 10 the model column was null
  // in every row while the request row beside it knew the model, so the field was never once filled.
  assertEquals(turnFailureRow({ requestId: null, step: "serve", reason: "x" }).model_identifier, "unknown");
  assertEquals(turnFailureRow({ requestId: null, step: "serve", reason: "x", modelIdentifier: "   " }).model_identifier, "unknown");
  assertEquals(turnFailureRow({ requestId: null, step: "serve", reason: "x", modelIdentifier: null }).model_identifier, "unknown");
  assertEquals(
    turnFailureRow({ requestId: null, step: "serve", reason: "x", modelIdentifier: "qwen/qwen3.8-27b" }).model_identifier,
    "qwen/qwen3.8-27b",
  );
});

Deno.test("the sentence has one door, and a cause row has one writer", async () => {
  const source = await Deno.readTextFile(ROUTER);
  // The import and the door's own return. A producer that builds the sentence itself fails here.
  // One occurrence: the import. The door produces the sentence through failureSentenceFor, which is
  // the only place a code becomes words, so no producer can build its own.
  assertEquals((source.match(/PRESSURE_ANSWER/g) ?? []).length, 1, "the sentence is produced outside the one door");
  // 20 Dec: the door also takes whether the turn completed work, so a failure sentence is not wider
  // than the row behind it. The one door still chooses the words by cause.
  assert(source.includes("return failureSentenceFor(failure.reason, options);"), "the door stopped choosing the sentence by cause");
  // The full row and its minimum fallback, both inside writeTurnFailure.
  assertEquals((source.match(/from\("suly_turn_failures"\)/g) ?? []).length, 2, "a cause row is written outside the one writer");
  // Every path the rule names takes the door: the claim gate, the claim error, the failedResponse
  // wrapper, the staged loop, every failed worker, the agent loop's dead end, a model that answered
  // nothing, both stream failures, and the last resort around the whole request.
  const doors = (source.match(/await pressureAnswer\(|await pressureAnswerIn\(/g) ?? []).length;
  assert(doors >= 9, `only ${doors} producers take the door`);
  assert(source.includes('reason: "request_claim_unavailable"'), "the claim gate still returns without a cause");
  // The same gate answers a reused request id: both codes go through the door, so neither can reach
  // the person with no row behind it.
  assert(source.includes('"request_id_conflict"'), "a reused request id can answer without the door");
  assert(source.includes("lastResortClient()"), "the last resort can still answer with no row");
});

Deno.test("a failure sentence says what happened and stops", async () => {
  const { FAILURE_SENTENCES: sentences, failureSentenceFor, PRESSURE_ANSWER: generic } = await import("./turn_failure.ts");
  // The sentence he read at 18:45 for a tool we had hidden is gone from every entry, including the
  // generic one. Each entry states what happened in one line and stops: no retry question, because a
  // floor is the one place we still write a sentence in her place and the same eight words on the end
  // of every failure is exactly the template a person learns to feel. If he wants another attempt he
  // asks, in his own words.
  for (const [code, sentence] of Object.entries({ ...sentences, generic })) {
    assert(!sentence.includes("في ضغط على الخدمة"), `${code} still blames the service: ${sentence}`);
    assert(!sentence.includes("الخدمة"), `${code} still speaks about the service: ${sentence}`);
    assert(!sentence.includes("تحب"), `${code} still offers the retry: ${sentence}`);
    assert(sentence.trim().endsWith("."), `${code} does not end on its fact: ${sentence}`);
  }
  // The cause he actually hit names what happened: the tool was not there to run.
  const unknown = failureSentenceFor("unknown_tool");
  assert(unknown.includes("أداة"), unknown);
  assertEquals(failureSentenceFor("a_code_nobody_defined"), generic);
});

Deno.test("the train question is answered with where the time lives, not with a sentence about her", async () => {
  const { liveSourceAnswer } = await import("./turn_failure.ts");
  const asked = "عايز أعرف ميعاد القطار بكرة الصبح من طنطا للقاهرة";
  const answer = liveSourceAnswer(asked);
  assert(answer.includes("القطارات"), answer);
  assert(answer.includes("https://www.enr.gov.eg/En/TrainSchedule.aspx"), answer);
  assert(answer.includes("مش هخترعلك ميعاد"), answer);
  assert(!answer.includes("في ضغط"), answer);
  // 20 Dec, the owner's correction: a question with no named official source used to fall back to the
  // appointments sentence, which answered «سعر آيفون ١٧ برو كام النهاردة؟» with «مش قادرة أشوف المواعيد
  // الحية». The fallback names no topic now, and a price question gets the price sentence.
  const price = liveSourceAnswer("عايز أعرف سعر الدولار النهاردة");
  assertEquals(price, (await import("./turn_failure.ts")).PRICE_SOURCE_ANSWER);
  assert(!price.includes("مواعيد") && !price.includes("ميعاد"), price);
  const other = liveSourceAnswer("إيه اللي حصل في الموضوع ده");
  assertEquals(other, (await import("./turn_failure.ts")).NEUTRAL_SOURCE_ANSWER);
});

Deno.test("every ending that can follow an empty search reads as a live-source ending", async () => {
  const { LIVE_SOURCE_ENDING_CODES, isLiveSourceEnding, failureSentenceFor } = await import("./turn_failure.ts");
  // One assertion per label, so a new ending code that forgets this list fails here.
  const labels = [
    "repeated_tool", "max_steps", "invalid_decision", "unknown_tool", "planner_failed",
    "agent_incomplete", "review_rejected", "answer_leaked_identifier", "answer_denied_held_evidence",
    "evidence_denial", "model_no_response", "model_timeout", "stream_error", "stream_incomplete",
    "stream_finalize_error", "all_workers_failed",
  ];
  for (const label of labels) {
    assert(LIVE_SOURCE_ENDING_CODES.has(label), `${label} is missing from the live-source endings`);
    assert(isLiveSourceEnding(label), `${label} does not map to a live-source ending`);
    // Each one has words of its own, and none of them is the load excuse.
    assert(!failureSentenceFor(label).includes("في ضغط"), `${label} still blames the service`);
  }
  // A code outside the list keeps its own ending.
  assert(!isLiveSourceEnding("insufficient_credits"));
  assert(!isLiveSourceEnding(""));
});

// The eight causes `suly_turn_failures` recorded on 21 Dec, and what the person was told for each.
//
// Seven of the eight ended on the one sentence: the cause was written to the row and the person got
// «الطلب ما اتنفذش». `review_rejected` and `turn_deadline` were worse than having no sentence: both
// had one in FAILURE_SENTENCES, and `sentenceForCode` reads OWNED_SENTENCES, so the sentence existed
// and nobody ever read it. The eighth, `live_source_unavailable`, is served at the call site instead
// (`content = liveSourceAnswer(...)` in the router), which is asserted below rather than assumed.
Deno.test("the eight causes the log recorded each say their own cause", async () => {
  const recorded = [
    "review_rejected",
    "reviewer_no_verdict",
    "figure_unsupported",
    "asked_for_secrets",
    "review_skipped_freshness_retry",
  ];
  const internals = ["خطوة", "أداة", "موديل", "مزود", "مراجعة", "كود", "خطأ", "سيرفر", "برومبت"];
  for (const code of recorded) {
    const sentence = sentenceForCode(code);
    assert(sentence !== PRESSURE_ANSWER, `${code} still shows the one sentence`);
    assertEquals(showsPressure(code), false, `${code} is still classified as a failure with no words`);
    assert(sentence.includes(". "), `${code} says what happened and not what comes after: ${sentence}`);
    assert(!hasRetryAdvice(sentence), `${code} promises that trying again will work: ${sentence}`);
    for (const word of internals) {
      assert(!sentence.includes(word), `${code} names something internal (${word}): ${sentence}`);
    }
    // Both doors must say the same thing: the app reads sentenceForCode, the router's error exit reads
    // failureSentenceFor. A cause that says one thing on one door and another on the other is the
    // defect this test exists for.
    assertEquals(failureSentenceFor(code), sentence, `${code} says two different things at the two doors`);
    assertEquals(sentenceForCode(code), failureSentenceFor(code), `${code} reads differently in the app and in the router`);
  }
  // Three of the eight are served by their own doors and are not moved here: `search_no_trusted_source`
  // has UNTRUSTED_SOURCES_ANSWER put on the reply where the search refused every page, and it stays in
  // PRESSURE_CODES on purpose so the health counters do not read a refused search as an execution
  // failure; `turn_deadline` speaks
  // through failureSentenceFor, which has a second variant for a turn that completed part of the work
  // and its own tests, and `live_source_unavailable` has its sentence put on the reply at the ending.
  // Both are asserted where they live rather than duplicated in this list.
  // The eighth: its sentence is put on the reply at the ending, not looked up from a table.
  const router = await Deno.readTextFile(ROUTER);
  assert(
    /reason === "live_source_unavailable"\) content = liveSourceAnswer\(/.test(router),
    "the live-source ending no longer puts its own sentence on the reply",
  );
  // The one sentence keeps its job: a cause nobody classified still gets it.
  assertEquals(sentenceForCode("a_cause_nobody_has_seen"), PRESSURE_ANSWER);
  assertEquals(showsPressure("a_cause_nobody_has_seen"), true);
});

Deno.test("one cause, one sentence, on every door - turn_deadline is the case that made the rule", () => {
  // It had a sentence in FAILURE_SENTENCES and showed the generic through sentenceForCode, so the app
  // and the router disagreed about the same ending. Both doors now call the same resolver.
  const server = failureSentenceFor("turn_deadline");
  assertEquals(sentenceForCode("turn_deadline"), server, "the app and the router disagree about turn_deadline");
  assert(server !== PRESSURE_ANSWER, "turn_deadline fell back to the one sentence");
  // The variant for a turn that finished part of the work stays, and it is still chosen on the server.
  const partial = failureSentenceFor("turn_deadline", { completedWork: true });
  assert(partial !== server, "the completed-work variant was lost");
  assert(partial.includes("نفّذت جزء منه"), `the completed-work variant says something else: ${partial}`);
  assertEquals(showsPressure("turn_deadline"), false, "turn_deadline is still listed as showing the one sentence");
});

Deno.test("a turn that already did part of the work never reads as if nothing happened", () => {
  // Owner's rule, 21 Dec: no path in the product returns nothing while it holds a finished result.
  // The three ways the agent loop can end a turn that had already run tools are the three that must
  // have a completed-work sentence, and each one must say the work exists instead of only the stop.
  // Measured on v679, request e54cb5e3: two finished tool results, and the person read the plain
  // repeated_tool sentence - «لقيت نفسي بعيد نفس الخطوة من غير ما أتقدّم، فوقفت» - which is true
  // about the loop and false about the work.
  for (const code of ["repeated_tool", "max_steps", "turn_deadline", "unknown_tool", "invalid_decision"]) {
    const plain = failureSentenceFor(code);
    const afterWork = failureSentenceFor(code, { completedWork: true });
    assert(afterWork !== plain, `${code} reads the same with and without finished work: ${afterWork}`);
    assert(/جزء/.test(afterWork), `${code} does not say part of the work was done: ${afterWork}`);
    assert(!/مفيش|مافيش|مش هديك/.test(afterWork), `${code} still tells the person nothing was done: ${afterWork}`);
  }
  // The plain sentence is unchanged for a turn that really did nothing: the exception is the work,
  // not the code.
  assertEquals(failureSentenceFor("repeated_tool"), FAILURE_SENTENCES.repeated_tool);
});
