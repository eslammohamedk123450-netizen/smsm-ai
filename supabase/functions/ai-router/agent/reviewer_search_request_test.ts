// A reviewer that asks for a search has named a gap a tool can fill, so the revision makes the call.
//
// Measured 19 Dec 11:06Z: feedback "Please run a search for today's USD exchange rate and provide the
// result with a source", the draft quoted nothing, the retry had no way to make the call, and the
// person got the withheld line while web.search sat on the surface.

import { assertEquals } from "jsr:@std/assert@1";
import { asksForASearch } from "./search_answer.ts";

Deno.test("the feedback that measured this asks for a search", () => {
  assertEquals(asksForASearch("Please run a search for today's USD exchange rate and provide the result with a source."), true);
  assertEquals(asksForASearch("Search the web and give me the rate with its source."), true);
  assertEquals(asksForASearch("Look it up before answering."), true);
  assertEquals(asksForASearch("ابحث عن سعر الدولار النهاردة وقولّي المصدر."), true);
});

Deno.test("feedback that asks for something else does not trigger a search", () => {
  assertEquals(asksForASearch("The draft doesn't answer the request and asks the user for a link; it should acknowledge lack of real-time data."), false);
  assertEquals(asksForASearch("The answer correctly acknowledges and records the requested information without fabricating anything."), false);
  assertEquals(asksForASearch(""), false);
});

Deno.test("the revision that searched answers from the rows, and is recorded", async () => {
  const ROUTER = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  assertEquals(ROUTER.includes("reviewer_retry_searched"), true, "the search the reviewer asked for leaves no row");
  assertEquals(ROUTER.includes("reviewer_retry_answered"), true, "the revision does not answer from the rows it fetched");
  assertEquals(
    ROUTER.includes('agentEvidence.some((entry) => entry.tool === "web.search")'),
    true,
    "a turn that already searched would search again on the reviewer's word",
  );
});
