import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { detectComposioToolkitRequestFromConversation } from "../_shared/composio.ts";
import { classifyIntent } from "../_shared/intent_classifier.ts";
import { resolveRequestExecutionMode } from "./execution_mode.ts";

/**
 * No card decides what a message is about, so no card can be asked before - or after - the intent.
 *
 * This file used to hold an ordering: the company intent had to be computed before the identity card,
 * because v310 shipped the company code and still answered «الشركة عملت ايه النهاردة؟» with the
 * founding year. On 14 Dec the cards themselves were removed from the chat path, so the ordering
 * question is gone and the property left to hold is stronger: the router contains no call site that
 * answers a turn from string matching. If one comes back, it comes back here first.
 *
 * The connector half of this file used to be worse than useless. It read index.ts and asserted that
 * the string `const detectedConnectorRequest = ` existed somewhere - under a test name that promised
 * the detection was "still computed, and still before any answer", which it never measured. A router
 * that computed the connector request and then ignored it, a detector that recognised nothing, a
 * calendar sentence that quietly became a connector: all three stayed green.
 *
 * What replaces it runs the decision itself. The detector, the calendar split, the mode resolution
 * and the retirement are the real functions the router calls, fed the way index.ts feeds them, and
 * the assertion is on the path the turn takes - chat or agent. The regression this catches is the one
 * the old test could not: a connector request that no longer opens the loop, which is a tool surface
 * of zero and a model that answers a Gmail question from memory.
 *
 * One thing is still read as text, and it says so: the absence of the canned-answer call sites below
 * has no behavioural form while `handleRequest` cannot be imported (index.ts starts `Deno.serve` at
 * module load and needs a Supabase client, a user and a model to run). That check stays a comment,
 * and it is the only one here.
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

type Turn = {
  /** what the person wrote this turn, after the voice marker is stripped */
  text: string;
  /** the client's own earlier user messages, newest last, as the door sends them */
  previous?: string[];
  /** what the door asked for; undefined is a door that sent no execution_mode at all (17 Dec) */
  requestedMode?: "chat" | "agent" | "auto";
  /** the plain-chat surface: no tools at all, so it never detects a connector */
  plainChat?: boolean;
};

type ConnectorDecision = {
  /** the detector's answer, before the router's calendar split */
  toolkit: string | null;
  /** what the router keeps as the turn's connector request */
  connector: string | null;
  /** what opens the loop: a connector request, a calendar request or a multi-read */
  hasConnectorRequest: boolean;
  /** the path the turn takes */
  mode: "chat" | "agent";
};

/**
 * index.ts:1560-1622, line for line: detection (skipped entirely on the plain-chat surface), the
 * calendar split, the loop-opening flag, and the resolution the router uses when the door did not
 * ask for chat. Kept beside the assertion so the inputs are the router's own.
 */
function connectorDecision(turn: Turn): ConnectorDecision {
  const intentText = turn.text;
  const detected = turn.plainChat ? null : detectComposioToolkitRequestFromConversation(intentText, turn.previous ?? []);
  const toolkit = detected?.toolkit ?? null;
  const detectedCalendarRequest = toolkit === "googlecalendar" ? detected : null;
  const detectedConnectorRequest = detected && toolkit !== "googlecalendar" ? detected : null;
  const hasConnectorRequest = Boolean(detectedConnectorRequest || detectedCalendarRequest);
  const mode = turn.plainChat && turn.requestedMode === "chat"
    ? "chat"
    : resolveRequestExecutionMode({
      requestedMode: turn.requestedMode,
      intent: classifyIntent(intentText).intent,
      hasConnectorRequest,
      hasAttachments: false,
      internalBrainCall: false,
      needsSkillWork: false,
      voiceRequest: false,
    });
  return {
    toolkit,
    connector: detectedConnectorRequest?.toolkit ?? null,
    hasConnectorRequest,
    mode,
  };
}

Deno.test("a request for a connected app opens the loop, and a sentence that only mentions one does not", () => {
  const requests: Array<[string, string]> = [
    ["هات آخر ٥ إيميلات من الجيميل", "gmail"],
    ["شوف آخر رسالة على Gmail", "gmail"],
    ["افتح الدرايف وهات ملف الإيجار", "googledrive"],
    ["ابعت إيميل لصاحب الشقة", "gmail"],
  ];
  for (const [sentence, toolkit] of requests) {
    const decision = connectorDecision({ text: sentence });
    assertEquals(decision.connector, toolkit, `«${sentence}» was not read as a ${toolkit} request`);
    assertEquals(
      decision.mode,
      "agent",
      `«${sentence}» asked for ${toolkit} and the turn stayed in chat: no tools, no connector, and the answer comes from memory`,
    );
  }
  // Naming an app is not asking to read it. The narrow direction is the safe one here: a sentence
  // that only mentions Gmail must not drag the turn into the loop.
  const mention = connectorDecision({ text: "الجيميل بقى بطيء النهاردة" });
  assertEquals(mention.connector, null, "a sentence that mentions Gmail without asking was read as a request");
  assertEquals(mention.mode, "chat", "a complaint about Gmail opened the agent loop");
});

Deno.test("a calendar sentence is not a connector request, and still opens the loop", () => {
  const decision = connectorDecision({ text: "إيه اللي عندي بكرة في الكالندر" });
  assertEquals(decision.toolkit, "googlecalendar", "the calendar sentence was not detected at all");
  assertEquals(
    decision.connector,
    null,
    "the calendar reached the natural-language connector path: it is reached through its named skills",
  );
  assertEquals(decision.mode, "agent", "a calendar question stayed in chat, where no calendar skill is offered");
});

Deno.test("a continuation with no app named keeps the connector the previous turn opened", () => {
  const decision = connectorDecision({
    text: "استخدم نفس الأداة وهات آخر 5 رسائل",
    previous: ["شوف آخر رسالة على Gmail"],
  });
  assertEquals(decision.connector, "gmail", "the follow-up lost the connector the thread was already about");
  assertEquals(decision.mode, "agent", "a follow-up to a Gmail request fell back to plain chat");
});

Deno.test("a door that asks for chat gets chat, and the plain-chat surface never detects a connector", () => {
  const asked = connectorDecision({ text: "هات آخر ٥ إيميلات من الجيميل", requestedMode: "chat" });
  assertEquals(asked.mode, "chat", "a door that asked for chat was overridden");
  const plain = connectorDecision({ text: "هات آخر ٥ إيميلات من الجيميل", plainChat: true });
  assertEquals(plain.toolkit, null, "the plain-chat surface detected a connector: it has no tools to hand it to");
  assertEquals(plain.mode, "chat", "a plain-chat turn was routed into the loop");
  assert(
    connectorDecision({ text: "هات آخر ٥ إيميلات من الجيميل" }).mode === "agent",
    "the same sentence on a door that did not ask for chat must open the loop - otherwise the two assertions above prove nothing",
  );
});
