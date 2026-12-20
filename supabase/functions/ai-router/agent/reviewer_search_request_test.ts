// A reviewer that asks for a search has named a gap a tool can fill, so the revision makes the call.
//
// Measured 19 Dec 11:06Z: feedback "Please run a search for today's USD exchange rate and provide the
// result with a source", the draft quoted nothing, the retry had no way to make the call, and the
// person got the withheld line while web.search sat on the surface.

import { assertEquals } from "jsr:@std/assert@1";
import { asksForASearch, composeSearchAnswer } from "./search_answer.ts";

Deno.test("the feedback that measured this asks for a search", () => {
  assertEquals(asksForASearch("Please run a search for today's USD exchange rate and provide the result with a source."), true);
  assertEquals(asksForASearch("Search the web and give me the rate with its source."), true);
  assertEquals(asksForASearch("Look it up before answering."), true);
  assertEquals(asksForASearch("ابحث عن سعر الدولار النهاردة وقولّي المصدر."), true);
});

// The sentence the reviewer actually wrote, copied from the row - not a phrasing written to fit the
// matcher. Source: tool_execution_logs, tool_name answer_gate:reviewer_retry_withheld, the turn's
// feedback field, turn 5048ba97, 20 Dec 08:57:08Z. It was missed by every pattern the function had,
// so the search the reviewer asked for was never made and the retry was withheld.
const MEASURED_REVIEWER_FEEDBACK =
  "Use the search tool to retrieve the current price of the iPhone 17 Pro 256 GB in Egypt and provide that price in the answer.";

Deno.test("the reviewer's own words ask for a search", () => {
  assertEquals(asksForASearch(MEASURED_REVIEWER_FEEDBACK), true);
  assertEquals(asksForASearch("Use the search before you answer."), true);
});

Deno.test("feedback that asks for something else does not trigger a search", () => {
  assertEquals(asksForASearch("The draft doesn't answer the request and asks the user for a link; it should acknowledge lack of real-time data."), false);
  assertEquals(asksForASearch("The answer correctly acknowledges and records the requested information without fabricating anything."), false);
  assertEquals(asksForASearch(""), false);
  // Praise, not a request: the imperative is what is matched, so the past tense must stay false.
  assertEquals(asksForASearch("The answer used the search tool correctly and the figure carries its source."), false);
});

// The other half of the condition: a search that ran has to reach the person as a reply carrying the
// figure and the source. A matcher that opens the branch and a composer that returns nothing leaves
// the same apology, one step later.
Deno.test("the rows the search returned become a reply with the figure and its source", () => {
  const rows = [
    {
      title: "سعر الدولار اليوم في البنوك المصرية",
      url: "https://www.almasryalyoum.com/example-1",
      content: "الدولار استقر عند 48.20 جنيه للشراء و48.35 للبيع في تعاملات اليوم",
      published_date: "2026-12-20",
    },
  ];
  const answer = composeSearchAnswer(rows, true);
  assertEquals(answer.length > 0, true, "the rows produced no reply at all");
  assertEquals(answer.includes("48.20"), true, "the reply does not carry the figure from the row");
  assertEquals(answer.includes("https://www.almasryalyoum.com/example-1"), true, "the reply does not carry the source");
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
