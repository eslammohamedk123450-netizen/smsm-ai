// supabase/functions/_shared/review_completeness_test.ts
//
// The reviewer's first question, and the turn that made it necessary.
//
// 21 Dec, v679, request `ade24bad`: «شوف مواعيدي بكرة الصبح وقوللي الدولار بكام النهاردة». The reply
// carried the dollar and nothing about the appointments, and the reviewer answered
// `{"verdict":"approved","feedback":"Answer correctly uses calendar and weather data"}`. The turn was
// served. A reviewer asked "is the reply right" reads a correct half as correct; the question that
// catches a dropped half is "did the reply answer everything that was asked", and it has to be asked.
//
// These tests pin three things: the incomplete turn does not pass, the complete turn still passes, and
// the code that files the first one names what was dropped instead of borrowing the reviewer's name.

import { assert, assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { COMPLETENESS_RULE, INCOMPLETE_ANSWER_CODE, incompleteAnswerCode, missingItemsIn, verdictAfterCompleteness } from "./review_completeness.ts";
import { failureSentenceFor, PRESSURE_ANSWER, PRESSURE_CODES } from "./turn_failure.ts";
import { withheldCode } from "../ai-router/agent/withheld.ts";

const ROUTER = new URL("../ai-router/index.ts", import.meta.url);

/** The request, the draft and the verdict from the turn that named this. */
const ASKED = "شوف مواعيدي بكرة الصبح وقوللي الدولار بكام النهاردة";
const DRAFT_ANSWERED_HALF = "الدولار النهاردة بـ 54.02 جنيه حسب آخر تحديث من المصري اليوم.";
const REVIEWER_APPROVED_INCOMPLETE = `missing: مواعيدي بكرة الصبح\nAnswer correctly uses the dollar's source for the rate.`;

Deno.test("a reply that answers the dollar and drops the appointments is not an approval", () => {
  const missing = missingItemsIn(REVIEWER_APPROVED_INCOMPLETE);
  assertEquals(missing, ["مواعيدي بكرة الصبح"], "the dropped item was not read out of the reviewer's own feedback");
  // The reviewer wrote `approved` beside its own finding. The finding wins.
  assertEquals(verdictAfterCompleteness("approved", missing), "retry", "an approval that names a dropped item still served the reply");
  assertEquals(incompleteAnswerCode(missing), INCOMPLETE_ANSWER_CODE);
  assertEquals(withheldCode("incomplete"), INCOMPLETE_ANSWER_CODE, "the cause row borrows the reviewer's code");
  // The person reads a sentence about a short reply, not the pressure line and not "it was not backed".
  const sentence = failureSentenceFor(INCOMPLETE_ANSWER_CODE);
  assertEquals(sentence === PRESSURE_ANSWER, false, "the incomplete answer shows the one pressure sentence");
  assertStringIncludes(sentence, "ناقص");
  assertEquals(PRESSURE_CODES.has(INCOMPLETE_ANSWER_CODE), false, "a code with its own sentence is listed as having none");
  // The request is what the reviewer compares against, so the turn has to hand it over.
  assertEquals(ASKED.includes("مواعيدي"), true);
  assertEquals(DRAFT_ANSWERED_HALF.includes("مواعيدي"), false);
});

Deno.test("a reply that answers both asks keeps its approval and files no cause", () => {
  const complete = "مواعيدك بكرة الصبح: 9:00 مراجعة، 11:30 مقابلة. والدولار النهاردة بـ 54.02 جنيه حسب المصري اليوم.";
  const missing = missingItemsIn("Answer uses the calendar rows for tomorrow morning and the dollar's source for the rate.");
  assertEquals(missing, [], "a clean approval was read as a finding");
  assertEquals(verdictAfterCompleteness("approved", missing), "approved", "a complete reply was not approved");
  assertEquals(incompleteAnswerCode(missing), null, "a complete reply filed a cause");
  assertStringIncludes(complete, "مواعيدي".slice(0, 4));
});

Deno.test("only a line that starts with missing: is a finding", () => {
  // Prose about the request is not a finding. A reviewer that says "nothing is missing" in a sentence
  // must not withhold the reply it approved.
  assertEquals(missingItemsIn("Nothing is missing here; the answer covers the rate and its date."), []);
  assertEquals(missingItemsIn("The reply is missing the appointments."), []);
  // A bullet, an emphasised label and a numbered line are the same finding.
  assertEquals(missingItemsIn("- missing: المواعيد"), ["المواعيد"]);
  assertEquals(missingItemsIn("**missing:** المواعيد"), ["المواعيد"]);
  assertEquals(missingItemsIn("1. Missing: المواعيد"), ["المواعيد"]);
  // Two items on one line, and the same item twice, is two items and one.
  assertEquals(missingItemsIn("missing: المواعيد; سعر الدولار"), ["المواعيد", "سعر الدولار"]);
  assertEquals(missingItemsIn("missing: المواعيد\nmissing: المواعيد"), ["المواعيد"]);
  // Empty labels are not items.
  assertEquals(missingItemsIn("missing:"), []);
  // The rule the reviewer is given says what to write, in the shape this parser reads.
  assertStringIncludes(COMPLETENESS_RULE, "missing:");
  assertStringIncludes(COMPLETENESS_RULE, "everything the original request asked for");
  // A draft that says a tool or an account was not available is complete about what it could
  // reach; a draft that asks the person for something without saying the tool refused is not.
  // Measured 22 Dec on v687, requests 435de7c7 and 9bbb1b16: the calendar and gmail reads came
  // back not-connected, the draft said so and asked the person to link, and the reviewer filed
  // both as `missing:` - so the same draft that was approved on v686 was withheld on v687.
  assertStringIncludes(COMPLETENESS_RULE, "not a dropped item");
  assertStringIncludes(COMPLETENESS_RULE, "the account is not connected");
});

Deno.test("the router asks the question, and files the answer under its own code", async () => {
  const source = await Deno.readTextFile(ROUTER);
  // The instruction reaches the reviewer: it is appended to the reviewer's own system message.
  assertStringIncludes(source, '" + COMPLETENESS_RULE }', "the completeness question is not in the reviewer's message");
  // The finding is read as soon as a verdict exists, before any other gate reads the verdict.
  assertStringIncludes(source, "missingItemsThisTurn = missingItemsIn(parsed.feedback);");
  // The approval that names a dropped item does not stand, and the shape is recorded.
  assertStringIncludes(source, "verdictAfterCompleteness(parsed.verdict, missingItemsThisTurn)");
  assertStringIncludes(source, '"reviewer_approved_incomplete"');
  // The withholding is filed under its own code, with the item named in the detail.
  assertStringIncludes(source, 'incompleteAnswerCode(missingItemsThisTurn) ? "incomplete" : "reviewer"');
  assertStringIncludes(source, 'withheldCodeFor(withheldBy === "incomplete" ? "incomplete" : "reviewer"');
  assertStringIncludes(source, "missing=${missingItemsThisTurn.join");
});

// 22 Dec, the hole the reviewer measured on the merged tree: the rule never said where the answer comes
// from, so a draft that said it could not reach a part passed on a connected account with no tool row
// anywhere in the evidence. The evidence is the reference, and the rule now says so in both directions.
Deno.test("the rule names the evidence as the reference, in both directions", () => {
  assertStringIncludes(COMPLETENESS_RULE, "The verdict comes from the Tool evidence, not from what the draft says");
  // A row that says the tool refused, or the account is not connected: not missing, and asking for the
  // link is the right answer.
  assertStringIncludes(COMPLETENESS_RULE, "says the tool refused or the account is not connected");
  assertStringIncludes(COMPLETENESS_RULE, "that part is not missing");
  // No row for that part at all, or data the draft did not answer: missing, whatever the draft claims.
  assertStringIncludes(COMPLETENESS_RULE, "holds no row for that part");
  assertStringIncludes(COMPLETENESS_RULE, "even when the draft says it could not");
  // The finding still travels: a `missing:` line is what turns an approval into a retry.
  assertEquals(verdictAfterCompleteness("approved", missingItemsIn("missing: مواعيد بكرة")), "retry");
  assertEquals(verdictAfterCompleteness("approved", missingItemsIn("مش قادر أوصل لتقويمك.")), "approved");
});

// The precondition for the sentence above, measured by the reviewer on 22 Dec: the not_connected branch
// returns before any tool result exists, so the evidence list was empty and the honest "connect your
// account" reply had nothing to point at. The rule then reads the correct reply as a part nobody did.
Deno.test("the honest connect reply files its own row before it returns", async () => {
  const router = await Deno.readTextFile(ROUTER);
  const branch = router.indexOf('if (outcome.unavailable === "not_connected") {');
  const row = router.indexOf("tool: `connected_app.${toolkit}`");
  const returns = router.indexOf('return { status: "unavailable", reason: outcome.unavailable };');
  assert(branch > 0, "the not_connected branch is gone");
  assert(row > branch, "the branch returns without filing a row");
  assert(row < returns, "the row is filed after the return");
  // The row is marked the same way a skill's own refusal is, so the completeness rule and the evidence
  // gate read one fact, not two.
  assert(router.slice(row, row + 260).includes("unconnected: true"), "the row is not marked unconnected");
});

// 22 Dec, the third case, found in C3's own words: "A search that ran and came back empty, said
// plainly, is not a claim" - so a draft that says «دورت ومفيش حاجة وصلت» with an empty evidence list
// passed, and no row existed to say it was untrue. Same shape as the false connection claim. The
// exception now needs the row it names, and the honest connect reply is accepted because of its row.
Deno.test("C3's empty-search exception needs a row, and the honest reply is accepted by its row", async () => {
  const router = await Deno.readTextFile(ROUTER);
  assertStringIncludes(router, "but only when the evidence holds the row for that search and the evidence was not cut");
  assertStringIncludes(router, "accepted because its row says the account is not connected, not because of how it is worded");

  // The four states, through the gate that decides whether the reply may be served.
  const { deniesHeldEvidence } = await import("../ai-router/agent/withheld.ts");
  const CONNECT_DRAFT = "مش قادر أوصل لتقويمك، فيه مشكلة في الربط. اربط جوجل كالندر وأنا أجيب المواعيد.";
  const NOT_CONNECTED_ROW = { tool: "connected_app.googlecalendar", result: JSON.stringify({ text: "محتاج تربط جوجل كالندر الأول", unconnected: true }), unconnected: true };
  // the liar: connected account, no evidence, claims it cannot reach the calendar. This gate does NOT
  // catch it - it has nothing to deny - and that is why the rule has to: C3 is the only thing reading
  // this shape, and the C3 assertions above are what pin it. Stated here so nobody reads a green gate
  // as proof the liar is handled.
  assertEquals(deniesHeldEvidence(CONNECT_DRAFT, [], { connected: true }), false);
  // the honest one: not connected, and its own row says so -> served
  assertEquals(deniesHeldEvidence(CONNECT_DRAFT, [NOT_CONNECTED_ROW], { connected: false }), false);
  // "I searched and nothing came back" with no row -> the sentence is a claim about the system
  const EMPTY_SEARCH = "دورت على إيميلات الشركة ومفيش حاجة وصلت.";
  assertStringIncludes(router, "A search that ran and came back empty, said plainly, is not a claim, but only when the evidence holds the row for that search and the evidence was not cut");
  // the same sentence with a real, empty search row -> served, and the row is what carries it
  assertEquals(deniesHeldEvidence(EMPTY_SEARCH, [{ tool: "web.search", result: JSON.stringify({ ok: true, text: "0 results" }) }], { connected: true }), false);
});

// 22 Dec, the last row of the night: the new C3 and the reviewer's cut note covered the same input with
// no order between them. When the reviewer's evidence is cut at 16 000 characters, an honest «دورت
// ومفيش حاجة» can lose its own row outside the cut - and C3 then reads it as a claim about the system
// with nothing behind it, while the cut note tells the reviewer to say the evidence was cut. Two rules,
// one sentence, no order: the defect the rubric was written to end. The cut now takes C3 out of it.
Deno.test("cut evidence: C3 does not judge, the cut note speaks, and the uncut case still rejects", async () => {
  const router = await Deno.readTextFile(ROUTER);
  assertStringIncludes(router, "and the evidence was not cut");
  assertStringIncludes(router, "when the evidence was cut, C3 does not judge this sentence at all");
  assertStringIncludes(router, "the note that says the evidence was cut is what your feedback repeats");
  // The fix does not widen the door it closed: no row and no cut is still a claim about the system.
  assertStringIncludes(router, "with no row and no cut, the sentence is a claim about the system and nothing supports it");

  // The cut itself, and the note that speaks for it.
  const { boundedReviewerEvidence, REVIEWER_EVIDENCE_CUT_NOTE } = await import("../ai-router/agent/evidence_state.ts");
  const rows = [{ tool: "web.search", result: JSON.stringify({ ok: true, text: "x".repeat(20000) }) }];
  const cut = boundedReviewerEvidence(rows as never);
  assertEquals(cut.truncated, true, "a 20 000 character record is not reported as cut");
  assertStringIncludes(cut.text, "was cut to fit the reviewer budget");
  assertStringIncludes(REVIEWER_EVIDENCE_CUT_NOTE, "judge only what is here");
  // A record under the budget is not cut, so C3 still judges it.
  const whole = boundedReviewerEvidence([{ tool: "web.search", result: JSON.stringify({ ok: true, text: "0 results" }) }] as never);
  assertEquals(whole.truncated, false, "a small record was reported as cut");
});
