// A read settles the claim. It does not settle the numbers inside the claim.
//
// The retry added on 19 Dec calls the page a draft said it read, then re-evaluates the claim with the
// result in hand. That repairs the sentence's first half and leaves its second half alone: a draft
// saying «قرأت الصفحة، والدولار 48.20» becomes true about the reading and stays false about the rate.
// A reply that is half true is worse than one that is plainly unbacked, because the person now has a
// reason to believe the number. So the sentence keeps its place and loses the figure the page does not
// carry - the same shape as the quoted-span guard, checked on the text instead of trusted to a prompt.

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { figuresIn, retryableClaim, stripClaimSentences, ungroundedFigureSentences, unsupportedActionClaims } from "./reviewer_claims.ts";
import { ungroundedSpans } from "./pre_route.ts";

const PAGE = `سعر الدولار في البنوك المصرية اليوم
استقر سعر الدولار عند 48.20 جنيه للشراء و48.35 جنيه للبيع في تعاملات اليوم.`;

Deno.test("a figure the page does not carry costs its sentence", () => {
  const draft = "قرأت الصفحة، والدولار استقر عند 51.75 جنيه للشراء.";
  assertEquals(ungroundedFigureSentences(draft, PAGE).length, 1);
});

Deno.test("a figure the page carries keeps its sentence", () => {
  const draft = "قرأت الصفحة، والدولار استقر عند 48.20 جنيه للشراء.";
  assertEquals(ungroundedFigureSentences(draft, PAGE), []);
});

Deno.test("a date is not a figure", () => {
  assertEquals(figuresIn("تحديث 19 ديسمبر 2026"), []);
  assertEquals(figuresIn("سعر 48.20 و 1,250 جنيه"), ["48.20", "1,250"]);
});

Deno.test("a page with no digits at all leaves no figure standing", () => {
  assertEquals(ungroundedFigureSentences("الدولار 48.20 النهاردة.", "الصفحة مفيهاش أرقام").length, 1);
});

// The sequence the turn actually runs, in the order it runs it: the claim is unsupported, the retry
// calls the page, the claim becomes supported, and the figure is the part still standing.
Deno.test("the read settles the claim and the figure still goes", () => {
  const draft = "قرأت الصفحة. والدولار استقر عند 51.75 جنيه للشراء.";
  const emptyEvidence: { tool: string; result: string }[] = [];

  // Before the call: the read claim has no trace, and it is a read - safe to settle by reading.
  const before = unsupportedActionClaims(draft, emptyEvidence);
  assertEquals(before.length, 1);
  const claim = retryableClaim(draft, emptyEvidence);
  assertEquals(claim?.kind, "read");
  assertEquals(claim?.acts, false);

  // The call comes back with the page. The claim now has its trace.
  const evidence = [{ tool: "reading.link_summary", result: PAGE }];
  assertEquals(unsupportedActionClaims(draft, evidence), []);

  // And the figure the page does not carry is what the person would have acted on.
  const figures = ungroundedFigureSentences(draft, PAGE);
  assertEquals(figures.length, 1);
  const served = stripClaimSentences(draft, figures);
  assertEquals(/51\.75/u.test(served), false);
  assertEquals(/قرأت الصفحة/u.test(served), true);
});

// Why the figure check is not the quoted-span guard: that one reads quotes, and a bare number is not
// quoted. Written down here so the next reader does not delete one of them as a duplicate.
Deno.test("the quoted-span guard alone does not catch a bare figure", () => {
  const draft = "قرأت الصفحة، والدولار 51.75 جنيه للشراء.";
  assertEquals(ungroundedSpans(draft, PAGE), []);
  assertEquals(ungroundedFigureSentences(draft, PAGE).length, 1);
});

Deno.test("a reply emptied by the figure strip is withheld, not served empty", () => {
  const draft = "الدولار 51.75 جنيه للشراء.";
  const figures = ungroundedFigureSentences(draft, PAGE);
  assertEquals(stripClaimSentences(draft, figures).trim(), "");
});
