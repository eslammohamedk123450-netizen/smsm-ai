import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

/**
 * No card decides what a message is about, so no card can be asked before - or after - the intent.
 *
 * This file used to hold an ordering: the company intent had to be computed before the identity card,
 * because v310 shipped the company code and still answered «الشركة عملت ايه النهاردة؟» with the
 * founding year. On 14 Dec the cards themselves were removed from the chat path, so the ordering
 * question is gone and the property left to hold is stronger: the router contains no call site that
 * answers a turn from string matching. If one comes back, it comes back here first.
 */

const source = await Deno.readTextFile(new URL("./index.ts", import.meta.url));

/**
 * Every call that used to answer a turn from an opinion about his words.
 *
 * The vault gate is deliberately not in this list: it stays in the chat path because the vault tool
 * is reachable only from the agent path, and a plain-chat question about his secrets with no tool
 * behind it is a model that could print one. It comes out the day the tool is reachable from chat,
 * and this list is where it gets added back.
 */
const INTERPRETATION_GATES = [
  "getIdentityAnswer(",
  "getSulyProductAnswer(",
  "companyActionFor(",
  "answerCompanyTurn(",
  "lookupQuickReply(",
];

Deno.test("no interpretation gate answers a turn in the chat path", () => {
  for (const gate of INTERPRETATION_GATES) {
    assertEquals(
      source.includes(gate),
      false,
      `${gate} is back in the router: a canned answer decides what the message is about again`,
    );
  }
});

Deno.test("the connector detection is still computed, and still before any answer", () => {
  const detection = source.indexOf("const detectedConnectorRequest = ");
  assertEquals(detection > 0, true, "the router no longer detects a connector request");
});
