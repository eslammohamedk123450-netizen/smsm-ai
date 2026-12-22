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

import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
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
