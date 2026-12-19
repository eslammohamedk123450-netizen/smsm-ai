// A claim about a search is settled by searching, and the reply is measured against the result.
//
// Measured 19 Dec on v580: the same question, the same prompt, the same model, two minutes apart.
// 08:51 answered «مش هأقولك حاجة مش متأكد منها» with web.search on the surface and never called;
// 08:54 searched twice and answered with the rate and its source. The planner is probabilistic, so
// the guard is not a safety net here - it is what serves. The retry that settles a read claim now
// settles a search claim the same way: one call, the result into the evidence, the reply measured
// against it, and the figures the result does not carry are the only thing removed. No second writer.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { stripClaimSentences, ungroundedFigureSentences } from "./reviewer_claims.ts";

const HERE = new URL("./", import.meta.url);
const ROUTER = await Deno.readTextFile(new URL("../index.ts", HERE));

Deno.test("the search retry exists, is guarded by the surface, and spends one attempt", () => {
  assert(ROUTER.includes('retryClaim.kind === "search"'), "the search claim has no retry");
  assert(ROUTER.includes("const searchOnSurface = policyTools.some"), "the retry does not check that web.search is on the surface");
  assert(ROUTER.includes("claimRetryUsed += 1"), "the retry does not spend the one attempt");
  assert(ROUTER.includes('"claim_retried"'), "the retry leaves no counter row");
  assert(ROUTER.includes('"claim_retry_failed"'), "a failed retry leaves no row");
});

Deno.test("the retry adds evidence and measures the reply, it does not rewrite it", () => {
  assert(ROUTER.includes('agentEvidence.push({ tool: "web.search"'), "the search result never reaches the evidence");
  assert(ROUTER.includes("ungroundedFigureSentences(content, searched.text)"), "the reply is not measured against the search result");
  // The only thing that removes text is the sentence remover the claim guard already used.
  const block = ROUTER.slice(ROUTER.indexOf('retryClaim.kind === "search"'), ROUTER.indexOf('retryClaim.kind === "read"'));
  assertEquals(/content\s*=\s*(?!servedFigures)/.test(block.replace(/content = servedFigures;/, "")), false, "the retry writes new prose");
});

Deno.test("a query that is not concrete is a failed retry, not a search", () => {
  assert(ROUTER.includes("isConcreteSearchQuery(searchQuery)"), "the retry searches with any sentence");
  assert(ROUTER.includes('"kind=search reason=query_not_concrete"'), "the refusal leaves no row");
});

Deno.test("the figures a search does not carry are the ones that go", () => {
  const reply = "بحثت ولقيت الدولار عند 54.08 جنيه للشراء النهاردة.";
  const searchText = "سعر الدولار اليوم 54.08 جنيه للشراء في البنك المركزي https://example.test";
  assertEquals(ungroundedFigureSentences(reply, searchText), []);
  const wrong = "بحثت ولقيت الدولار عند 61.40 جنيه للشراء النهاردة.";
  const figures = ungroundedFigureSentences(wrong, searchText);
  assertEquals(figures.length, 1);
  assertEquals(stripClaimSentences(wrong, figures).includes("61.40"), false);
});
