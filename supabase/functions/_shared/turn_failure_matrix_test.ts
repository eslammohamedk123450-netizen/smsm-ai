// supabase/functions/_shared/turn_failure_matrix_test.ts
//
// The server-side wording rows of the failure matrix, one test per row: 8, 9, 10, 30, 31, 42, 43,
// 44, 45, 46.
//
// The rule these rows share: the server answers in Arabic, in words a person can read, whatever the
// client does with the body. A client that passes the body through shows Arabic; a client that maps
// the code shows the same sentence. A code, a provider, a model, a project, a path, a price and a
// count stay in the log and in the cause row, never in the words.
//
// Run with: deno test --allow-read --node-modules-dir=auto supabase/functions/_shared/turn_failure_matrix_test.ts
// The same command the workflow runs, permission and all: the tests read the router source.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  failureBody,
  OWNED_SENTENCES,
  PRESSURE_ANSWER,
  PRESSURE_CODES,
  sentenceForCode,
  showsPressure,
} from "./turn_failure.ts";
import { EVIDENCE_CHAR_LIMIT, EVIDENCE_CUT_INSTRUCTION, EVIDENCE_TRUNCATED_NOTE, evidencePromptBlock, evidencePromptGapNote, honestyNotes } from "../ai-router/agent/evidence_state.ts";

const ROUTER = new URL("../ai-router/index.ts", import.meta.url);

/** Arabic, no Latin letters, no digits: the only shape a sentence a person reads may have. */
function assertOnlyArabic(where: string, sentence: string) {
  assert(sentence.trim().length > 0, `${where} is empty`);
  assert(!/[A-Za-z]/.test(sentence), `${where} carries Latin letters: ${sentence}`);
  assert(!/[0-9]/.test(sentence), `${where} carries a number: ${sentence}`);
  assert(!/[٠-٩]/.test(sentence), `${where} carries an Arabic-Indic number: ${sentence}`);
}

/** Machinery a person must never read in a failure sentence. */
const MACHINERY = [
  "API",
  "model",
  "provider",
  "table",
  "database",
  "function",
  "endpoint",
  "token",
  "quota",
  "credit",
  "hold",
  "route",
  "catalog",
  "JSON",
  "HTTP",
];

function assertNoMachinery(where: string, sentence: string) {
  for (const word of MACHINERY) {
    assert(!sentence.toLowerCase().includes(word.toLowerCase()), `${where} names ${word}: ${sentence}`);
  }
}

Deno.test("row 8: a restricted model speaks Arabic, carries its code, and no reason text", async () => {
  const body = failureBody("model_restricted");
  assertEquals(body, { error: OWNED_SENTENCES.model_restricted, code: "model_restricted" });
  assertOnlyArabic("row 8", body.error);
  assertNoMachinery("row 8", body.error);
  const source = await Deno.readTextFile(ROUTER);
  // The restriction is a pick the person can change, so it keeps its own words and its 423.
  assert(source.includes('jsonResponse({ error: OWNED_SENTENCES.model_restricted }, 423, req)'), "the restriction lost its own sentence or its status");
  assert(!source.includes("temporarily restricted pending administrator"), "the English restriction sentence came back");
});

Deno.test("row 9: a duplicate send speaks Arabic, and so do the claim's own two refusals", async () => {
  assertEquals(failureBody("request_in_progress").error, OWNED_SENTENCES.request_in_progress);
  assertOnlyArabic("row 9 in flight", OWNED_SENTENCES.request_in_progress);
  // A claim that could not be made is a failure of the turn: it reads the one sentence, and the
  // database's own words never reach the person.
  assertEquals(failureBody("request_claim_unavailable").error, PRESSURE_ANSWER);
  assertEquals(showsPressure("request_claim_unavailable"), true);
  assertEquals(failureBody("request_already_ended").error, OWNED_SENTENCES.request_already_ended);
  assertOnlyArabic("row 9 already ended", OWNED_SENTENCES.request_already_ended);
  const source = await Deno.readTextFile(ROUTER);
  assert(source.includes('jsonResponse(failureBody("request_claim_unavailable"), 503, req)'), "the claim failure does not speak for itself");
  assert(source.includes('jsonResponse(failureBody("request_already_ended"), 410, req)'), "the finished-with-no-answer case does not speak for itself");
  assert(!source.includes("Could not establish a safe request session"), "the claim failure is English again");
  assert(!source.includes("no longer has a replayable response"), "the finished-with-no-answer case is English again");
});

Deno.test("row 10: a request too big for one go speaks Arabic and names no limit", async () => {
  const body = failureBody("credit_reservation_invalid");
  assertEquals(body.error, OWNED_SENTENCES.credit_reservation_invalid);
  assertOnlyArabic("row 10", body.error);
  assertNoMachinery("row 10", body.error);
  const source = await Deno.readTextFile(ROUTER);
  assert(source.includes('OWNED_SENTENCES.credit_reservation_invalid }, 422, req)'), "the too-big refusal lost its sentence or its status");
  assert(!source.includes("Estimated credit reservation exceeds the configured safety limit"), "the English limit sentence came back");
});

Deno.test("row 30: a tool result the reader cannot read is said out loud", async () => {
  const notes = honestyNotes({ entries: [{ tool: "connected_app.read", result: "not json" }] });
  assertEquals(notes.length, 1);
  assertOnlyArabic("row 30", notes[0]);
  // The note is not a generic apology: it says the step ran and its result could not be read.
  assert(notes[0].includes("اشتغلت"), "the note does not say the step ran");
  const source = await Deno.readTextFile(ROUTER);
  assert(source.includes("entries: answerReadTheEvidence ? agentEvidence : []"), "the answer is not told which evidence could not be read");
  assert(source.includes("const notes = honestyNotes({"), "the notes never reach the answer");
});

Deno.test("row 31: evidence cut for a prompt stays valid JSON, is marked, and the answer is told", async () => {
  const small = [
    { tool: "web.search", result: JSON.stringify({ data: { results: [{ title: "أ" }] } }) },
    { tool: "connected_app.read", result: JSON.stringify({ data: { results: [{ title: "ب" }] } }) },
  ];
  const fits = evidencePromptBlock(small);
  assertEquals(fits.truncated, false);
  assertEquals(JSON.parse(fits.text), small);

  const big = [
    { tool: "web.search", result: JSON.stringify({ data: { results: [{ title: "أ".repeat(400) }] } }) },
    { tool: "web.search", result: JSON.stringify({ data: { results: [{ title: "ب".repeat(400) }] } }) },
    { tool: "connected_app.read", result: JSON.stringify({ data: { results: [{ title: "ج".repeat(400) }] } }) },
  ];
  const cut = evidencePromptBlock(big, 900);
  assertEquals(cut.truncated, true);
  // The prompt is JSON the model can read, not a string sliced in the middle of an object.
  const parsed = JSON.parse(cut.text) as { truncated?: boolean; omitted_results?: number; evidence?: Array<{ tool: string; result: string }> };
  assertEquals(parsed.truncated, true);
  assertEquals(parsed.omitted_results, big.length - (parsed.evidence?.length ?? 0));
  assert((parsed.evidence?.length ?? 0) < big.length, "nothing was cut, so the test proves nothing");
  // Every kept result is whole: a reader downstream can still parse each one.
  for (const entry of parsed.evidence ?? []) {
    assert(entry.result.length > 0);
    JSON.parse(entry.result);
  }
  // A single result that fits the whole budget is never cut, so the budget cannot split one result.
  const single = evidencePromptBlock([{ tool: "web.search", result: "x".repeat(200) }], EVIDENCE_CHAR_LIMIT);
  assertEquals(single.truncated, false);

  // The person is told, in Arabic, when the evidence was cut.
  const notes = honestyNotes({ truncated: true });
  assertEquals(notes, [EVIDENCE_TRUNCATED_NOTE]);
  assertOnlyArabic("row 31", EVIDENCE_TRUNCATED_NOTE);

  // So is the model writing the answer, while it writes: a note at the end does not stop an answer
  // from being confidently about a result that was cut out of its prompt.
  assertEquals(evidencePromptGapNote(false), "");
  assert(evidencePromptGapNote(true).includes(EVIDENCE_CUT_INSTRUCTION));
  assertOnlyArabic("row 31 prompt instruction", EVIDENCE_CUT_INSTRUCTION);

  const source = await Deno.readTextFile(ROUTER);
  assert(!source.includes("JSON.stringify(agentEvidence).slice("), "a prompt still slices the serialized evidence");
  // The refusal gate was the fourth prompt to slice it, added after the first two were fixed. Name the
  // call and read the arguments it is actually given, so the slice cannot come back under another name.
  const guardSites = source.split("guardRefusalTurn({").slice(1);
  assert(guardSites.length > 0, "the refusal gate is gone, so this check proves nothing");
  for (const site of guardSites) {
    const close = site.indexOf("});");
    const args = close > 0 ? site.slice(0, close) : site.slice(0, 3000);
    assert(!args.includes("JSON.stringify(agentEvidence).slice("), "a refusal gate is given sliced evidence");
  }
  assert(guardSites[0].slice(0, 3000).includes('evidence: agentEvidence.length > 0 ? evidenceBlock.text : ""'), "the refusal gate is not given the shared evidence block");
  assert(source.includes("const evidenceBlock = evidencePromptBlock(agentEvidence);"), "the prompts do not share one bounded evidence block");
  assert(source.includes("if (evidenceBlock.truncated) evidenceTruncated = true;"), "a cut for a prompt does not reach the answer");
  assertEquals(source.split("${evidenceGap}").length - 1, 3, "a prompt that carries evidence is not told about the cut");
  assert(source.includes("evidence_truncated: evidenceTruncated"), "the turn does not record that its evidence was cut");
  // The gate: the sentence is about the answer, so it is only sayable when the answer was written
  // from the block. A cut in a prompt nothing was written from stays in the cause row as evidence.
  assert(source.includes("const answerReadTheEvidence = summarizerCandidateUsed !== null;"), "the cut note is not gated on what the answer was written from");
  assert(source.includes("entries: answerReadTheEvidence ? agentEvidence : []"), "the unreadable note is not gated on what the answer was written from");
  assert(source.includes("truncated: answerReadTheEvidence && evidenceTruncated,"), "the cut note is not gated on what the answer was written from");
});

Deno.test("row 42: a hold that cannot take its cost is settled, never left open", async () => {
  const source = await Deno.readTextFile(ROUTER);
  // Both finalize sites go through the settlement, which releases at zero instead of leaving the
  // hold open. The behaviour itself is proven in agent/credit_settlement_test.ts; this pins the
  // wiring, because a settlement nobody calls reconciles nothing.
  assertEquals(source.split("settleCreditHold({").length - 1, 2, "a finalize site does not use the settlement");
  assert(source.includes("reconciled: settlement.reconciled"), "the turn does not report whether the hold was reconciled");
  assert(source.includes("settled: settlement.settled"), "the turn does not report whether the hold was settled");
});

Deno.test("row 43: a failed reservation does not send him to top up for nothing", async () => {
  const body = failureBody("credit_reservation_unavailable");
  assertEquals(body.error, OWNED_SENTENCES.credit_reservation_unavailable);
  assertOnlyArabic("row 43", body.error);
  assert(!body.error.includes("رصيد"), "a failed hold points at the balance");
  assert(!body.error.includes("balance"), "a failed hold points at the balance");
  // The balance is named only where it truly is the cause, and even there with no number and no price.
  assert(OWNED_SENTENCES.insufficient_credits.includes("رصيد"), "the insufficient-credits sentence no longer names the balance");
  assertOnlyArabic("row 43 balance", OWNED_SENTENCES.insufficient_credits);
  const source = await Deno.readTextFile(ROUTER);
  assert(!source.includes("Could not reserve credits for this request."), "the English reservation sentence came back");
});

Deno.test("row 44: no eligible model speaks one sentence, not the settings", async () => {
  const body = failureBody("no_eligible_model");
  assertEquals(body.error, OWNED_SENTENCES.no_eligible_model);
  assertOnlyArabic("row 44", body.error);
  assertNoMachinery("row 44", body.error);
  // A profile or level that cannot serve the request has nothing the person can act on.
  assertEquals(sentenceForCode("profile_context_unavailable"), PRESSURE_ANSWER);
  assertEquals(sentenceForCode("suly_profile_unavailable"), PRESSURE_ANSWER);
  const source = await Deno.readTextFile(ROUTER);
  for (const old of ["لوحة الإدارة", "راجع ربط نماذج", "لوحة النماذج", "مفتاح API", "تعذر تحميل إعدادات مستوى"]) {
    assert(!source.includes(old), `a failure still names machinery: ${old}`);
  }
});

Deno.test("row 45: a catalog or health read that fails speaks Arabic at the server", async () => {
  assertEquals(failureBody("model_catalog_unavailable").error, PRESSURE_ANSWER);
  assertEquals(failureBody("model_health_unavailable").error, PRESSURE_ANSWER);
  const source = await Deno.readTextFile(ROUTER);
  assert(source.includes('jsonResponse({ error: PRESSURE_ANSWER }, 500, req), "model_catalog_unavailable"'), "the catalog read does not answer in the one sentence");
  assert(source.includes('jsonResponse({ error: PRESSURE_ANSWER }, 500, req), "model_health_unavailable"'), "the health read does not answer in the one sentence");
  assert(!source.includes("Could not load the model routing catalog."), "the English catalog sentence came back");
  assert(!source.includes("Could not load model health status."), "the English health sentence came back");
});

Deno.test("row 46: every candidate failing speaks the one sentence, at the server", async () => {
  const body = failureBody("model_no_response");
  assertEquals(body.error, PRESSURE_ANSWER);
  assertEquals(body.code, "model_no_response");
  assertEquals(failureBody("chat_provider_unavailable").error, PRESSURE_ANSWER);
  const source = await Deno.readTextFile(ROUTER);
  assert(source.includes('error: PRESSURE_ANSWER, code: "model_no_response"'), "the no-response answer no longer carries the sentence and the code");
  assert(!source.includes("No eligible free_race or paid_fallback model returned a response."), "the English no-response sentence came back");
});

Deno.test("every row's sentence is Arabic, carries no code, and the ten rows are all mapped", () => {
  const rows: Record<string, string> = {
    "row 8 model_restricted": "model_restricted",
    "row 9 request_in_progress": "request_in_progress",
    "row 9 request_claim_unavailable": "request_claim_unavailable",
    "row 9 request_already_ended": "request_already_ended",
    "row 10 credit_reservation_invalid": "credit_reservation_invalid",
    "row 43 credit_reservation_unavailable": "credit_reservation_unavailable",
    "row 43 insufficient_credits": "insufficient_credits",
    "row 44 no_eligible_model": "no_eligible_model",
    "row 44 profile_context_unavailable": "profile_context_unavailable",
    "row 45 model_catalog_unavailable": "model_catalog_unavailable",
    "row 45 model_health_unavailable": "model_health_unavailable",
    "row 46 model_no_response": "model_no_response",
    "row 46 chat_provider_unavailable": "chat_provider_unavailable",
  };
  for (const [row, code] of Object.entries(rows)) {
    const sentence = sentenceForCode(code);
    assertOnlyArabic(row, sentence);
    assertNoMachinery(row, sentence);
    // One code, one decision: the sentence is either the one sentence or the code's own words.
    const decided = PRESSURE_CODES.has(code) || Object.prototype.hasOwnProperty.call(OWNED_SENTENCES, code);
    assert(decided, `${code} has no decision behind it`);
    assertEquals(sentence, showsPressure(code) ? PRESSURE_ANSWER : OWNED_SENTENCES[code]);
  }
  // A code nobody mapped still reads Arabic, never the code itself.
  assertOnlyArabic("unmapped", failureBody("something_new").error);
  assertEquals(failureBody("something_new").code, "something_new");
});

Deno.test("no failure body the router builds for a person carries Latin letters or a number", async () => {
  const source = await Deno.readTextFile(ROUTER);
  const wrapped = source.match(/failedResponse\(/g) ?? [];
  assert(wrapped.length >= 8, `only ${wrapped.length} failure wrappers found; the scan is wrong, not the code`);
  // Every sentence handed to the wrapper is written here, so a literal that is English is caught at
  // the source rather than at the screen.
  for (const match of source.matchAll(/failedResponse\(jsonResponse\(\{ error: "([^"]*)"/g)) {
    assertOnlyArabic("a wrapped failure body", match[1]);
  }
  // The two sites that answer before the wrapper exists use the same body builder, so they cannot
  // drift back to a hand-written string.
  for (const match of source.matchAll(/jsonResponse\(failureBody\("([a-z_]+)"\)/g)) {
    assert(PRESSURE_CODES.has(match[1]) || Object.prototype.hasOwnProperty.call(OWNED_SENTENCES, match[1]), `${match[1]} has no decision behind it`);
  }
});
