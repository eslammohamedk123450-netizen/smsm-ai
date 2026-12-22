// supabase/functions/ai-router/agent/reviewer_claims_test.ts
//
// A reviewer may not approve a claim the turn has no trace of.
//
// Measured 18 Dec, turn p570-a: «البحث اللي عملته رجع من غير أي نتيجة أقدر أستخدمها», no search ran,
// and the verdict was approved - «The draft correctly refuses to send an email directly, asks for
// necessary details, and contains no invented...». The reviewer was reading style, not evidence.
//
// Three cases, and the third is the one that makes the rule safe to enforce: a search that ran and
// came back empty, said plainly, is the truth about the turn - not a claim.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { WITHHELD_LINES, feedbackQuotesDraft, stripClaimSentences, unsupportedActionClaims, verdictWithClaims, withheldText } from "./reviewer_claims.ts";

const CLAIM = "مش قادر أجهز الإيميل دلوقتي: البحث اللي عملته رجع من غير أي نتيجة أقدر أستخدمها.";

Deno.test("a search claim with no evidence is a claim, and forces a rejection", () => {
  const claims = unsupportedActionClaims(CLAIM, []);
  assertEquals(claims.length > 0, true, "the claim was not seen");
  assertEquals(verdictWithClaims("approved", claims), "rejected", "an approval covered a claim with no trace");
  // A retry cannot fix a claim: it is a statement about what happened, not a style.
  assertEquals(verdictWithClaims("retry", claims), "rejected");
});

Deno.test("the same words with a real search behind them are approved", () => {
  const evidence = [{ tool: "web.search", result: "{\"data\":{\"results\":[]}}" }];
  assertEquals(unsupportedActionClaims(CLAIM, evidence), [], "a backed claim was read as unsupported");
  assertEquals(verdictWithClaims("approved", []), "approved");
});

Deno.test("a search that ran and came back empty, said plainly, is not a claim", () => {
  const said = "بحثت على النت ومفيش نتايج مفيدة عن السعر النهاردة.";
  assertEquals(unsupportedActionClaims(said, []), [], "the truth about a failed search was read as a claim");
  assertEquals(verdictWithClaims("approved", []), "approved");
});

Deno.test("a draft that claims nothing is never touched", () => {
  const said = "أستاذ محمد، بخصوص البويلر، محتاج حد يبص عليه الأسبوع ده. ممكن تبعتلي رقمه؟";
  assertEquals(unsupportedActionClaims(said, []), []);
  assertEquals(verdictWithClaims("approved", []), "approved");
});

Deno.test("the rule is in the reviewer's prompt and the check is applied where the verdict lands", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  // 22 Dec: the prompt is seven numbered criteria, and this rule is C3. Pinned to the criterion
  // rather than to the sentence that used to carry it, so a rewording keeps the guard and a removal
  // of the rule still fails. If the rubric is reworded, change this assertion in the same commit and
  // say why: a test that goes red on a deliberate change teaches people to ignore red.
  assert(source.includes("C3 - Every sentence that says an action happened"), "the reviewer prompt does not carry the rule (C3)");
  // 21 Dec: the verdict the turn acts on is the completeness verdict, so the claim check reads that
  // one. The reviewer's own verdict is still what it wrote; the finding is applied before the claims.
  // 22 Dec: the completeness verdict now comes from `verdictForDraft`, which is what the criterion
  // table decides. The claim check still wraps that verdict, which is the wiring this asserts.
  assert(source.includes("verdictWithClaims(verdictForDraft("), "the verdict is not checked against the evidence");
  assert(source.includes('"reviewer_claim_stripped"'), "a claim that cost its sentence leaves no row");
});

Deno.test("the five cases the design promised", () => {
  // 1. A claim with no trace, in a reply that is otherwise an answer: the sentence goes, the answer
  //    is served. The claim is a defect in a sentence.
  const mixed = "بحثت ولقيت إن الأسعار اتغيرت.\n\nأستاذ محمد، بخصوص البويلر، محتاج حد يبص عليه الأسبوع ده.";
  const claims = unsupportedActionClaims(mixed, []);
  assertEquals(claims.length, 1);
  const repaired = stripClaimSentences(mixed, claims);
  assertEquals(repaired.includes("بحثت"), false, repaired);
  assertEquals(repaired.includes("البويلر"), true, `the answer was thrown away with the claim: ${repaired}`);

  // 2. A reply that was nothing but the claim cannot be served as written: one honest line, not an
  //    empty reply and not the rejected text.
  const onlyClaim = "بحثت ولقيت 54.19 جنيه.";
  const only = unsupportedActionClaims(onlyClaim, []);
  assertEquals(stripClaimSentences(onlyClaim, only).trim(), "", "an all-claim reply left text behind");
  // Changed 19 Dec on the owner's instruction: one prepared line served every time reads as an
  // answer and is not one. Every line says the reply was stopped and why, none says the service failed.
  assert(WITHHELD_LINES.length >= 3, "there is only one withheld line, so every withheld reply looks the same");
  for (const line of WITHHELD_LINES) {
    assertEquals(/حصلت مشكلة|فشل/u.test(line), false, `the withheld line hides behind a failure phrase: ${line}`);
    assertEquals(/(مش معايا|معنديش|مش هأقولك|مش هألفه)/u.test(line), true, `the withheld line does not read as an answer: ${line}`);
    assertEquals(/(جزء|هبعته|أبعته|أعيده)/u.test(line), false, `the withheld line reads like machinery: ${line}`);
  }
  assertEquals(withheldText("نص الرد") === withheldText("نص الرد"), true, "the same draft gets a different line twice");

  // 3. A rejection that names no sentence degrades to a repair: the reply is served.
  const sound = "أستاذ محمد، بخصوص البويلر، محتاج حد يبص عليه الأسبوع ده.";
  assertEquals(feedbackQuotesDraft("the answer is not good enough", sound), false, "an unquoted rejection was read as a quote");
  assertEquals(feedbackQuotesDraft(`The sentence «${sound}» invents a fact.`, sound), true, "a quoted rejection was not seen");

  // 4. A quoted rejection withholds, and the row says why.
  //    (The verdict itself is applied in index.ts; the wiring is asserted in the test below.)

  // 5. The turn that started it: p570-a's sentence, with no search behind it.
  const p570 = "مش قادر أجهز الإيميل دلوقتي: البحث اللي عملته رجع من غير أي نتيجة أقدر أستخدمها.";
  const p570Claims = unsupportedActionClaims(p570, []);
  assertEquals(p570Claims.length > 0, true, "the p570-a claim was not seen");
  assertEquals(stripClaimSentences(p570, p570Claims).includes("البحث اللي عملته"), false);
});

Deno.test("the wiring: a claim costs its sentence, an unquoted rejection degrades, a quoted one withholds", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  assert(source.includes("stripClaimSentences(content, unsupported)"), "the claim does not cost its sentence");
  assert(source.includes("reviewer_rejection_unquoted"), "an unquoted rejection is not recorded as degraded");
  assert(source.includes('reviewVerdict = "retry"'), "an unquoted rejection does not degrade to a repair");
  assert(source.includes("withheldBy = claimsEmptiedTheReply"), "a quoted rejection does not withhold the reply");
  assert(source.includes('incompleteAnswerCode(missingItemsThisTurn) ? "incomplete" : "reviewer"'), "a quoted rejection no longer names which stage withheld it");
  assert(source.includes("withheldText(content, latestUserMessage)"), "the withheld reply is not chosen for the draft it replaces");
  assert(!source.includes("content = WITHHELD_LINES[0]"), "the one prepared withheld line is back on the claim path");
});

Deno.test("«البحث رجع مفيش نتيجة» is a search claim, not a fact about a search", () => {
  // Measured 19 Dec on the dollar turn (v588, 12:45): the planner answered twice with no tool call, the
  // second answer said «البحث رجع مفيش أي نتيجة», and unsupportedActionClaims returned [] - the family
  // knew «بحثت» and «البحث اللي عملته» but not this shape. The claim retry, the one path that would have
  // made the search and served the rate, never fired; the reviewer withheld the turn instead.
  const said = "مش قادر أجاوب دلوقتي: البحث رجع مفيش أي نتيجة مفيهاش سعر قابل للاستخدام، فمفيش رقم أقدر أقوله على أساسه سعر النهاردة.";
  const claims = unsupportedActionClaims(said, []);
  assertEquals(claims.length, 1, `the shape is still invisible: ${JSON.stringify(claims)}`);

  // With a search that ran, the same sentence is backed and must not be touched.
  const backed = unsupportedActionClaims(said, [{ tool: "web.search", result: "{}" } as never]);
  assertEquals(backed.length, 0, "a search that ran still reads as an unbacked claim");
});

Deno.test("the split Egyptian negative is the same claim: «البحث ما رجعش»", () => {
  // Measured 19 Dec on v590: the draft said «البحث ما رجعش مصدر صالح», the pattern knew «مرجعش» and not
  // «ما رجعش», the claim retry never fired, and the turn was withheld instead of searched. «ما» before
  // the verb and «ش» after it is how people write it.
  const said = "البحث ما رجعش مصدر صالح يقدر يجاوب على السؤال، فمفيش رقم أقدر أقوله دلوقتي.";
  assertEquals(unsupportedActionClaims(said, []).length, 1, "the split negative is still invisible");
  assertEquals(unsupportedActionClaims("بحثت ما لقيتش حاجة عن السعر.", []).length <= 1, true, "the split negative over-fires");
});

Deno.test("the reviewer is told to search, never to accept the gap", async () => {
  const ROUTER = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  // 22 Dec: the rule is C5, and the closing line of the rubric keeps the explicit prohibition. Reword
  // the rubric and this assertion moves with it in the same commit.
  assert(ROUTER.includes("C5 - The answer does not answer a question by asking the person for something a tool on the surface could get"),
    "the reviewer prompt no longer sends a gap a tool could fill back to the search (C5)");
  assert(ROUTER.includes("never ask the answer to acknowledge its limits instead of using a tool that is on the surface"),
    "the prompt that produced «acknowledge lack of real-time data» is back");
});
