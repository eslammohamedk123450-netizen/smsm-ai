// The evidence-denial gate: one bounded second call, and a one-line refusal when it does not work.
//
// The owner's rules, 15 Dec. A gate that withholds on the first draft turns a good search into a
// sentence of ours, so the draft is re-asked once with the tool result quoted and nothing else. The
// retry is bounded by the turn's clock, not by how short the draft is. If the second draft still
// denies the evidence, the turn says one short line, not a paragraph about our own gate.
import { assert, assertEquals } from "jsr:@std/assert";
import { EVIDENCE_RETRY_BUDGET_MS, evidenceRetryMessages, shouldRetryDeniedEvidence, WITHHELD_EVIDENCE_TEXT, WITHHELD_TEXT } from "./withheld.ts";

Deno.test("inside the budget a denied draft is re-asked", () => {
  assert(shouldRetryDeniedEvidence({ elapsedMs: 5_000, quotedEvidenceChars: 400, poolsAvailable: 2 }));
  assert(shouldRetryDeniedEvidence({ elapsedMs: EVIDENCE_RETRY_BUDGET_MS, quotedEvidenceChars: 400, poolsAvailable: 1 }), "the budget is inclusive");
});

Deno.test("past the budget he gets the line, not a longer wait for a maybe", () => {
  assertEquals(shouldRetryDeniedEvidence({ elapsedMs: EVIDENCE_RETRY_BUDGET_MS + 1, quotedEvidenceChars: 400, poolsAvailable: 2 }), false);
  // The dollar turn at 11:01 was 45,624ms at the gate: it is past the budget, so it does not wait again.
  assertEquals(shouldRetryDeniedEvidence({ elapsedMs: 45_624, quotedEvidenceChars: 400, poolsAvailable: 2 }), false);
});

Deno.test("no evidence or no model means no second call", () => {
  assertEquals(shouldRetryDeniedEvidence({ elapsedMs: 1_000, quotedEvidenceChars: 0, poolsAvailable: 2 }), false);
  assertEquals(shouldRetryDeniedEvidence({ elapsedMs: 1_000, quotedEvidenceChars: 400, poolsAvailable: 0 }), false);
  assertEquals(shouldRetryDeniedEvidence({ elapsedMs: -1, quotedEvidenceChars: 400, poolsAvailable: 2 }), false);
  assertEquals(shouldRetryDeniedEvidence({ elapsedMs: Number.NaN, quotedEvidenceChars: 400, poolsAvailable: 2 }), false);
});

Deno.test("the retry carries the tool result and never tells her to use it", () => {
  const evidence = '{"tool":"research.deep_search","result":{"answer":"الدولار 48.20 جنيه"}}';
  const messages = evidenceRetryMessages("الدولار بكام النهاردة؟", evidence);
  const user = messages.find((message) => message.role === "user")!.content;
  assert(user.includes(evidence), "the tool result is quoted as the turn received it");
  assert(user.includes("الدولار بكام النهاردة؟"), "the request is the person's own sentence");
  const whole = messages.map((message) => message.content).join("\n");
  for (const instruction of ["Use it", "use the", "Based on the", "استخدم", "اعتمد", "بناءً على", "من خلال"]) {
    assert(!whole.includes(instruction), `the retry instructs the writer: ${instruction}`);
  }
  assert(!/draft/i.test(whole), "the denied draft is not handed back, or the same sentence comes back");
});

Deno.test("the second refusal is one line in her voice, not the paragraph", () => {
  assert(WITHHELD_EVIDENCE_TEXT.length < 60, `the refusal is ${WITHHELD_EVIDENCE_TEXT.length} characters`);
  assert(String(WITHHELD_EVIDENCE_TEXT) !== String(WITHHELD_TEXT), "the paragraph is not the line");
  assert(WITHHELD_EVIDENCE_TEXT.trim().split(/[.؟!]/).filter((part) => part.trim().length > 0).length === 1, "one sentence, then stop");
  for (const leak of ["موديل", "خطوة", "كود", "جرّب", "حاول", "المشكلة"]) {
    assert(!WITHHELD_EVIDENCE_TEXT.includes(leak), `the refusal explains our own machinery: ${leak}`);
  }
  assert(!/\d/.test(WITHHELD_EVIDENCE_TEXT), "no counts, stages or codes in the refusal");
});
