// supabase/functions/ai-router/agent/evidence_denial_strip_test.ts
//
// The row that named this, 20 Dec `572e381d` on v619: `review_verdict: approved` and
// `withheld_by: evidence_denial` on the same turn. The reviewer read the draft and approved it, and the
// gate that protects against a false claim about the evidence replaced the whole reply with one line.
// The claim lives in a sentence, so the sentence is what goes; the approved reply stands without it.
//
// These are the two shapes that were live: a draft that denies a tool result it was given and then
// answers anyway, and a draft whose whole body is the denial.

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { deniesHeldEvidence, feedbackNamesADefect, reviewerApprovedTheDraft, reviewVerdictRow, stripDenyingSentences, verdictContradictsItsFeedback } from "./withheld.ts";

const MAIL_ROWS = [{ tool: "gmail.search", result: JSON.stringify([{ subject: "الصيانة اتأجلت للخميس", from: "landlord@example.test" }]) }];

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

Deno.test("a denial sentence leaves the approved reply standing without it", () => {
  const draft = "مش قادرة أشوف الإيميلات دلوقتي. الرد المقترح: تمام، الصيانة يوم الخميس الجاي، وأنا موافق على الميعاد الجديد، وهكون موجود من الصبح.";
  check(deniesHeldEvidence(draft, MAIL_ROWS), "the draft does not deny the row it was given, so this test is about nothing");
  const stripped = stripDenyingSentences(draft, MAIL_ROWS);
  assertEquals(stripped.removed, 1, "the sentence that denied the evidence was kept");
  assertEquals(stripped.text, "الرد المقترح: تمام، الصيانة يوم الخميس الجاي، وأنا موافق على الميعاد الجديد، وهكون موجود من الصبح.");
  check(!deniesHeldEvidence(stripped.text, MAIL_ROWS), "what stands still denies the evidence");
  check(stripped.text.length >= 40, "the surviving reply is too short to be served, so the gate would withhold anyway");
});

Deno.test("a reply that is only the denial leaves nothing to serve", () => {
  const draft = "مش قادرة أشوف الإيميلات دلوقتي.";
  const stripped = stripDenyingSentences(draft, MAIL_ROWS);
  assertEquals(stripped.removed, 1);
  assertEquals(stripped.text, "");
  check(stripped.text.length < 40, "an empty reply was measured as long enough to serve");
});

Deno.test("a reply that denies nothing is left exactly as it was", () => {
  const draft = "الرد المقترح: تمام، الصيانة يوم الخميس الجاي، وأنا موافق على الميعاد الجديد، وهكون موجود من الصبح.";
  const stripped = stripDenyingSentences(draft, MAIL_ROWS);
  assertEquals(stripped.removed, 0);
  assertEquals(stripped.text, draft);
});

Deno.test("with no tool result the gate has nothing to protect and strips nothing", () => {
  const draft = "مش قادرة أشوف الإيميلات دلوقتي. الرد المقترح: تمام، الصيانة يوم الخميس الجاي، وأنا موافق.";
  const stripped = stripDenyingSentences(draft, []);
  assertEquals(stripped.removed, 0, "a sentence was removed on a turn that held no evidence");
  assertEquals(stripped.text, draft);
});

Deno.test("an approval is only an approval when a verdict was parsed out of a reviewer's answer", () => {
  // The freshness gate approves drafts with no reviewer model at all, so the verdict alone cannot say
  // a reviewer read anything. Measured 20 Dec: a row that claimed an approval it did not have.
  check(reviewerApprovedTheDraft({ verdict: "approved", verdictParsed: false, reviewerUsed: false }) === false,
    "a turn with no parsed verdict was counted as an approval");
  check(reviewerApprovedTheDraft({ verdict: "approved", verdictParsed: false, reviewerUsed: true }) === false,
    "a reviewer that was called but returned no verdict was counted as an approval");
  check(reviewerApprovedTheDraft({ verdict: "retry", verdictParsed: true, reviewerUsed: true }) === false,
    "a retry verdict was counted as an approval");
  check(reviewerApprovedTheDraft({ verdict: "approved", verdictParsed: true, reviewerUsed: true }) === true,
    "a parsed approval was not counted as one");
});

Deno.test("a row with no reviewer verdict says so, and says which kind of none it was", () => {
  // Measured 20 Dec, `339338a8`: approved on a row where no reviewer model answered.
  const asked = reviewVerdictRow({ verdictParsed: false, verdict: "approved", candidatesTried: 2 });
  assertEquals(asked.review_verdict, null, "a row with no parsed verdict reported one");
  assertEquals(asked.review_state, "review_unavailable", "a pool that was asked and gave nothing usable was not named");
  const never = reviewVerdictRow({ verdictParsed: false, verdict: "approved", candidatesTried: 0 });
  assertEquals(never.review_verdict, null);
  assertEquals(never.review_state, "review_not_run", "a review that never ran was not named");
  const judged = reviewVerdictRow({ verdictParsed: true, verdict: "retry", candidatesTried: 1 });
  assertEquals(judged.review_verdict, "retry");
  assertEquals(judged.review_state, "retry");
});

Deno.test("a repaired rejection says repaired, and a refused one says refused", () => {
  // Measured 20 Dec, `5bcb7ea9`: rejected, repaired, served, and the row read `rejected`.
  const served = reviewVerdictRow({ verdictParsed: true, verdict: "rejected", candidatesTried: 1, repairOutcome: "served" });
  assertEquals(served.review_verdict, "rejected", "the reviewer's verdict was overwritten");
  assertEquals(served.review_state, "rejected_repaired");
  const refused = reviewVerdictRow({ verdictParsed: true, verdict: "rejected", candidatesTried: 1, repairOutcome: "refused" });
  assertEquals(refused.review_state, "rejected_repaired_refused");
  const untouched = reviewVerdictRow({ verdictParsed: true, verdict: "rejected", candidatesTried: 1, repairOutcome: "none" });
  assertEquals(untouched.review_state, "rejected", "a rejection with no repair attempt was named as repaired");
});

Deno.test("a verdict that contradicts its own sentence is not a verdict", () => {
  // Measured 20 Dec, `37f3d1b3`: rejected, with feedback saying the answer is correct.
  assertEquals(verdictContradictsItsFeedback({
    verdict: "rejected",
    feedback: "The answer correctly explains the lack of email-sending capability, provides a suitable email draft, and does not expose any private data.",
  }), true);
  // An ordinary rejection names something to do, and stands.
  assertEquals(verdictContradictsItsFeedback({
    verdict: "rejected",
    feedback: "Remove the request for the landlord's email address and simply provide the full email draft.",
  }), false);
  assertEquals(verdictContradictsItsFeedback({ verdict: "approved", feedback: "The answer correctly explains it." }), false);
  assertEquals(verdictContradictsItsFeedback({ verdict: "retry", feedback: "" }), false);
});

Deno.test("praise followed by a defect is a precise rejection, not a contradiction", () => {
  // The six shapes the reviewer named on v634: three of them were served as approved by the first
  // version of this check, because it read praise and found no order.
  const contradictions = [
    "The answer correctly explains the lack of email-sending capability, provides a suitable email draft, and does not expose any private data.",
  ];
  const rejections = [
    "The answer correctly states the price, but it comes from a different market.",
    "The draft is appropriate, however the source it cites does not exist.",
    "The answer correctly summarises the report, but the date is stale.",
    "الرد صح، بس السعر من سوق تاني.",
    "الرد مناسب، لكن المصدر مش موجود.",
    "The answer correctly provides the figure, except it is from an old listing.",
  ];
  for (const feedback of contradictions) {
    assertEquals(verdictContradictsItsFeedback({ verdict: "rejected", feedback }), true, `not seen as a contradiction: ${feedback}`);
  }
  for (const feedback of rejections) {
    assertEquals(verdictContradictsItsFeedback({ verdict: "rejected", feedback }), false, `a precise rejection was read as a contradiction: ${feedback}`);
  }
});

Deno.test("a clean approval is not a contradiction", () => {
  // The three approvals measured on v635 are the test: they must not be read as contradictions and
  // sent back into repair. The fourth shape - an approval beside a rewrite order - was measured on
  // `d04b0437` and turned out to be the same turn's earlier rejection, repaired and then approved
  // (gate rows 18:46:08 reviewer_verdict, 18:46:23 reviewer_repair_covered), so it is not an approval
  // at all and there is no evidence for an approved-direction guard.
  for (const feedback of [
    "The response provides a suitable rental extension letter as requested, aligns with the tone.",
    "The draft provides a concise apology without emojis, matching the request.",
    "The answer correctly notes the tool limitation, provides a suitable email draft, and does not expose personal data.",
    "The draft says you confirmed receipt of the report, but the request asks for a reply stating the report is ready and attached. Rewrite the response to say the report is prepared and attached.",
  ]) {
    assertEquals(verdictContradictsItsFeedback({ verdict: "approved", feedback }), false);
  }
});

Deno.test("an objection that names no defect does not buy a repair step", () => {
  // The measured shape, 20 Dec `37f3d1b3`: `rejected` beside a sentence that only praises. There is
  // nothing in it to repair, and the owner's rule is that this shape is withheld or served as
  // review_unavailable, never sent to the planner.
  assertEquals(
    feedbackNamesADefect(
      "The answer correctly explains the lack of email-sending capability, provides a suitable email draft, and does not expose any private data.",
    ),
    false,
  );
  // The shape that does buy the step: the objection names what is wrong.
  for (const feedback of [
    "The draft says you confirmed receipt of the report, but the request asks for a reply stating the report is ready and attached.",
    "The price comes from another market, which is wrong for Egypt.",
    "الرد بيقول إنه بعت الإيميل، بس مفيش أداة إرسال اشتغلت.",
    "السعر ده من سوق تاني، وده غلط لمصر.",
  ]) {
    assertEquals(feedbackNamesADefect(feedback), true);
  }
});
