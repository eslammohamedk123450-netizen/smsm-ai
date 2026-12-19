// A claim retry that runs the search and serves the old sentence has done nothing.
//
// Measured 19 Dec on v591: `answer_gate:claim_retried ... kind=search ok=yes` - the search ran and
// returned rows - the text came back byte for byte unchanged, the reviewer then asked for a search that
// had already run, and the person got the withheld line while the rows sat in the turn. The missing step
// was the one between the rows and the reply.
//
// The path now composes the answer from the rows, through the same writer the denied-search path uses,
// and records `claim_retry_answered` with the row count.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { answerDeniesSearchRan, composeSearchAnswer } from "./search_answer.ts";
import { unsupportedActionClaims } from "./reviewer_claims.ts";

const ROWS = [
  { title: "سعر الدولار اليوم", url: "https://example.invalid/usd", content: "54.08 جنيه للشراء و54.22 للبيع", published_date: "2026-12-19" },
];

Deno.test("the draft that says the search found nothing is still a claim after the search ran", () => {
  // This is why the text cannot simply be served: with the rows in hand the sentence is now false. The
  // two shapes that reach here are a search claim and a denial of the ability to search at all.
  const claimed = "البحث ما رجعش مصدر صالح يقدر يجاوب على السؤال، فمفيش رقم أقدر أقوله دلوقتي.";
  assert(unsupportedActionClaims(claimed, []).length > 0, "the search claim is no longer caught, so this test's premise changed");
  assert(answerDeniesSearchRan("لا أستطيع تصفح الإنترنت من هنا."), "the denial of the ability to search is no longer caught");
});

Deno.test("the rows make the answer, with the figure and its link", () => {
  const composed = composeSearchAnswer(ROWS, true);
  assert(composed.includes("54.08"), "the composed answer does not carry the figure the rows carry");
  assert(composed.includes("https://example.invalid/usd"), "the composed answer does not carry the source link");
});

Deno.test("the wiring composes the answer after a successful retry instead of serving the old sentence", async () => {
  const ROUTER = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  assert(ROUTER.includes('recordAnswerGate(\n                        "claim_retry_answered"'),
    "the retry no longer records that it answered from the rows");
  assert(ROUTER.includes("composeSearchAnswer(searchedRows,"), "the retry no longer composes from the rows it just fetched");
  assertEquals(ROUTER.includes("const stillClaims = unsupportedActionClaims(content, agentEvidence).length > 0 || answerDeniesSearchRan(content);"), true,
    "the retry no longer asks whether the draft still denies the search it just made");
});
