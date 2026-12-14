// The record a stopped promise leaves behind, wired where the reply is served.
//
// Two rows named `unrun_action_claim` were read on 14 Dec as "she promised him something and it never
// ran". They recorded the opposite: the guard stopped the promise before it left. The name now says
// what happened, the row says whether the turn was a test, and a completed request carries the text
// it served. These checks fail if any of the three drifts back.
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1";

const source = await Deno.readTextFile(new URL("./index.ts", import.meta.url));

Deno.test("the stopped-promise row is named for what happened", () => {
  assertEquals(source.includes("unrun_action_claim"), false, "the old name is back: it reads as a promise broken, not a promise stopped");
  const sites = source.split('reason: "action_claim_blocked"').length - 1;
  assertEquals(sites, 2, "a serve path stopped recording the blocked claim, or a new one appeared unnamed");
});

Deno.test("the cause row carries whether the turn was a test", () => {
  assertStringIncludes(source, "isTest: conversationIsTest", "the request context no longer knows whether the conversation is a test");
  assertStringIncludes(source, "turnFailureInsertRow(ctx,", "the cause row is built somewhere else, so is_test can drift");
});

Deno.test("a completed request reads back the text it served", () => {
  assertStringIncludes(source, "shouldReadServedText(status, responseMessageId, servedText)", "a completed request can again end with no record of what it served");
  assertStringIncludes(source, "p_response_text: servedText", "the served text is no longer the one stored");
});

Deno.test("a request records the question it was asked", () => {
  assertStringIncludes(source, "requestTextForRecord(originalUserInstruction)", "a request no longer records what it was asked");
  assertStringIncludes(source, ".update({ request_text: recordedRequestText })", "the question is no longer written onto the request row");
});
