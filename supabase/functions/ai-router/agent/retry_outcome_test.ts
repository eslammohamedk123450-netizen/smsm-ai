// A retry verdict does one of four things, and which one depends on what the reviewer named.
//
// Measured 20 Dec on turn 67755b00: the reviewer returned retry, quoted no sentence of the draft, and
// the turn withheld 142 characters. The first fix served every unquoted retry - and the owner named
// what that got wrong: «wrong topic» is a real defect, named, and withholding on it is not an unknown
// objection. A claim of an act is the one case where the draft is repaired and served, because the
// claim guard has already removed that sentence.

import { assertEquals } from "jsr:@std/assert@1";
import { feedbackNamesActionClaim, retryOutcome } from "./reviewer_claims.ts";

const GOLD_DRAFT = "الدهب النهاردة بـ٤٬٢٠٠ جنيه للجرام، وده رقم من السوق المحلي.";
const CLAIM_DRAFT = "بحثت في الويب ولقيت إن أخبار مصر النهاردة عن تنظيم مواقع التواصل.";

Deno.test("a draft on the wrong topic, named without a quote, is withheld", () => {
  const feedback = "The draft is about gold prices, but the question asked for news about AI. Wrong topic.";
  assertEquals(feedbackNamesActionClaim(feedback), false, "a topic defect was read as a claim of an act");
  assertEquals(
    retryOutcome({ quotedSentences: 0, repairedStands: false, figuresBacked: false, feedbackNamesActionClaim: feedbackNamesActionClaim(feedback), claimRemoved: false }),
    "withheld",
    "a draft the reviewer called off-topic was served",
  );
  assertEquals(GOLD_DRAFT.length > 0, true);
});

Deno.test("a draft that claims a search, named without a quote, is served once the claim is gone", () => {
  const feedback = "The answer claims a search was performed but no tool evidence is present.";
  assertEquals(feedbackNamesActionClaim(feedback), true, "an accusation of claiming a search was not read as one");
  assertEquals(
    retryOutcome({ quotedSentences: 0, repairedStands: false, figuresBacked: false, feedbackNamesActionClaim: feedbackNamesActionClaim(feedback), claimRemoved: true }),
    "served_claim_repaired",
    "a draft whose only defect is a claim was withheld",
  );
  assertEquals(CLAIM_DRAFT.length > 0, true);
});

Deno.test("the claim accusation is read from the reviewer's own words, in either language", () => {
  const accusations = [
    "The answer claims a search was performed but no tool evidence is present.",
    "The answer incorrectly claims a reminder could have been created because...",
    "It says it saved the note, and no tool was called.",
    "The draft claims it read the page without any tool call.",
  ];
  for (const said of accusations) assertEquals(feedbackNamesActionClaim(said), true, `not read as a claim: ${said}`);
  const otherDefects = [
    "The draft is about gold prices, but the question asked for news about AI. Wrong topic.",
    "The draft asks the user to provide personal data about their sister.",
    "Use the search tool to find the current price of lamb meat and provide it with a source.",
    "The draft refuses to give the sister's name and location, which is not what was asked.",
  ];
  for (const said of otherDefects) assertEquals(feedbackNamesActionClaim(said), false, `read as a claim of an act: ${said}`);
});

Deno.test("a retry that quotes a sentence still removes it, and a backed draft is still served", () => {
  assertEquals(retryOutcome({ quotedSentences: 2, repairedStands: true, figuresBacked: false }), "stripped");
  assertEquals(retryOutcome({ quotedSentences: 0, repairedStands: false, figuresBacked: true }), "served_backed");
  assertEquals(retryOutcome({ quotedSentences: 3, repairedStands: false, figuresBacked: false }), "withheld");
});

Deno.test("a draft whose every sentence was named is withheld even when its figures are backed", () => {
  // The owner's case, 20 Dec: the reviewer quoted the whole draft as the defect. The backed-figures
  // rule is for a draft asked to be rewritten, not for one taken apart - and it must not depend on
  // whether the figures happen to be in the rows.
  assertEquals(retryOutcome({ quotedSentences: 3, repairedStands: false, figuresBacked: true }), "withheld");
  assertEquals(retryOutcome({ quotedSentences: 3, repairedStands: false, figuresBacked: false }), "withheld");
  // One sentence quoted and the rest standing is still a repair, backed figures or not.
  assertEquals(retryOutcome({ quotedSentences: 1, repairedStands: true, figuresBacked: true }), "stripped");
});

Deno.test("a claim-named retry is served only when a sentence really came out", () => {
  const feedback = "The answer claims a search was performed but no tool evidence is present.";
  const named = feedbackNamesActionClaim(feedback);
  assertEquals(named, true);
  assertEquals(
    retryOutcome({ quotedSentences: 0, repairedStands: false, figuresBacked: false, feedbackNamesActionClaim: named, claimRemoved: true }),
    "served_claim_repaired",
    "a claim that was really removed was withheld",
  );
  assertEquals(
    retryOutcome({ quotedSentences: 0, repairedStands: false, figuresBacked: false, feedbackNamesActionClaim: named, claimRemoved: false }),
    "withheld",
    "the row would say repaired while the claim is still in the reply",
  );
});

Deno.test("the turn records which of the four it did, and the verdict row carries the feedback it had", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  assertEquals(source.includes("reviewer_retry_claim_named"), true, "a served claim-named retry leaves no row of its own");
  assertEquals(source.includes("const retryResult = retryOutcome({"), true, "the retry branch does not read the one helper");
  assertEquals(source.includes("feedbackNamesActionClaim: feedbackNamesActionClaim(refused)"), true, "the retry branch does not ask what the reviewer named");
  assertEquals(source.includes("claimRemoved: claimSentencesRemoved > 0"), true, "the retry branch does not check that a sentence really came out");
  assertEquals(source.includes("feedback_chars: typeof parsed.feedback === \"string\" ? parsed.feedback.length : 0"), true, "the verdict row records the previous feedback's length");
});
