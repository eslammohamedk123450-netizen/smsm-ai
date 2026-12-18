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
import { unsupportedActionClaims, verdictWithClaims } from "./reviewer_claims.ts";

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
  assert(source.includes("when the tool evidence holds no such tool"), "the reviewer prompt does not carry the rule");
  assert(source.includes("verdictWithClaims(parsed.verdict, unsupported)"), "the verdict is not checked against the evidence");
  assert(source.includes('recordAnswerGate(\n                "reviewer_approved_a_claim"') || source.includes('"reviewer_approved_a_claim"'), "an approval that covered a claim leaves no row");
});
