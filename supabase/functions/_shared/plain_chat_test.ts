import { plainChatEnabled } from "./plain_chat.ts";
import { applyEgyptianPersona } from "./egyptian_persona.ts";
import { EGYPTIAN_PERSONA_MARKER } from "./egyptian_persona.ts";
import { classifyIntent } from "./intent_classifier.ts";
import { chooseTurnExecutionMode } from "../ai-router/agent/turn_execution_mode.ts";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const none = () => undefined;

Deno.test("the switch is on for everyone unless one word turns it off", () => {
  check(plainChatEnabled({ env: none }) === true, "the default is on");
  check(plainChatEnabled({ env: (key: string) => (key === "S0LY_PLAIN_CHAT" ? "off" : undefined) }) === false, "one word turns it off");
  check(plainChatEnabled({ env: (key: string) => (key === "S0LY_PLAIN_CHAT" ? "ON" : undefined) }) === true, "anything else leaves it on");
});

Deno.test("what the model receives on the plain path: the persona, the memory, and his sentence", () => {
  // The chat branch composes exactly two things - the system prompt (identity + memory) and his
  // message - and the dispatch applies the persona to that array. This asserts the array, not the
  // functions that built it.
  const systemPrompt = "انت سولينا.\n\n[facts] بيفضل القهوة السادة الصبح.";
  const sent = applyEgyptianPersona([
    { role: "system", content: systemPrompt },
    { role: "user", content: "صباح الخير يا سولي" },
  ]);

  const system = sent.find((message) => message.role === "system");
  const body = typeof system?.content === "string" ? system.content : JSON.stringify(system?.content ?? "");
  check(body.includes(EGYPTIAN_PERSONA_MARKER), "the persona layer is in the request");
  check(body.includes("القهوة السادة"), "the memory block is in the request");
  check(!body.includes("Tools:"), "no tool list on the plain path");
  check(!body.includes("Execution mode:"), "no mode policy on the plain path");
  check(!body.includes("capability.open"), "no capability door on the plain path");
  check(sent.some((message) => message.role === "user" && message.content === "صباح الخير يا سولي"), "his words arrive unchanged");
});

/**
 * The switch, measured on the decision instead of on the lines that spell it.
 *
 * This test used to assert six `source.includes(...)` needles. The properties that are behaviour are
 * called now; the two detector gates stay text and are named as text, because they are still lines
 * inside index.ts (:1579, :1587) and no test can import handleRequest.
 */
function modeFor(input: {
  requestedMode?: "chat" | "agent" | "auto";
  plainChat: boolean;
  internalBrainCall?: boolean;
  chatWorkCall?: boolean;
  text: string;
}): "chat" | "agent" {
  return chooseTurnExecutionMode({
    requestedMode: input.requestedMode,
    chatWorkCall: input.chatWorkCall ?? false,
    plainChat: input.plainChat,
    internalBrainCall: input.internalBrainCall ?? false,
    intent: classifyIntent(input.text).intent,
    hasConnectorRequest: false,
    hasAttachments: false,
    latestUserMessage: input.text,
    previousUserMessages: [],
  });
}

const WORK = "لخص لي الفصل التاني";

Deno.test("the switch is wired: a plain turn that asked for chat stays chat, and a brain call is not downgraded", () => {
  // A caller who asks for chat gets chat, even when the sentence is work.
  check(modeFor({ requestedMode: "chat", plainChat: true, text: WORK }) === "chat", "a door that asked for chat was overridden");
  // Not `plainChat ? "chat"`: an internal brain call carries an agent job and must keep the agent path
  // when the router is the one deciding. Caught in review on 15 Dec, when the switch as written would
  // have downgraded every brain worker to prose.
  check(
    modeFor({ requestedMode: "auto", plainChat: true, internalBrainCall: true, text: WORK }) === "agent",
    "an internal brain call was downgraded to plain chat when the router was deciding",
  );
  // The case that guard actually decides: a brain call whose door asked for the agent path.
  check(
    modeFor({ requestedMode: "agent", plainChat: true, internalBrainCall: true, text: WORK }) === "agent",
    "a brain call whose door asked for the agent path was answered in plain chat",
  );
  // Measured on 18 Dec, after the decision moved into the module: with the early return keyed on an
  // explicit "chat", removing `!internalBrainCall` changes nothing observable - resolveExecutionMode
  // answers an explicit chat request with chat before it ever looks at the brain flag, and every other
  // mode falls through to it. So the two assertions above describe the behaviour and no longer
  // discriminate that guard. The plant that does turn this test red is the one below: the absent mode
  // read as a chat request.
  // "auto" is a request for the router to decide, which is a decision, not a chat.
  check(modeFor({ requestedMode: "auto", plainChat: true, text: WORK }) === "agent", "auto was answered as if it were chat");
  // And a door that sends no mode at all - which is what the door does - is a request to decide too.
  // This is the 17 Dec fix, written on release/v1 as `requestedExecutionMode === "chat" ? "chat"`:
  // every door turn was answered on chat with no tool on its surface because absence was read as chat.
  check(
    modeFor({ requestedMode: undefined, plainChat: true, text: WORK }) === "agent",
    "an absent mode was read as a chat request: that is the 17 Dec regression",
  );
  // A handed-off work turn is the agent path whatever the door asked for.
  check(modeFor({ requestedMode: "chat", plainChat: true, chatWorkCall: true, text: WORK }) === "agent", "a work turn was forced back to chat");
});

Deno.test("the two word-reading detectors are still gated on the plain surface, and that is read as text", async () => {
  // No behavioural form: these two expressions live in index.ts, which cannot be imported. Stated as
  // text on purpose, and named as the weaker check it is.
  const source = await Deno.readTextFile(new URL("../ai-router/index.ts", import.meta.url));
  const gates = [
    "plainChat ? null : detectComposioToolkitRequestFromConversation",
    "plainChat ? [] : detectComposioMultiReadRequest",
  ];
  for (const needle of gates) check(source.includes(needle), `the switch is not wired at: ${needle}`);
});

// The live tree's two rules, pinned where they now live.
//
// release/v1 pinned them as source text in ai-router/index.ts. dev moved the fifteen lines into
// agent/turn_execution_mode.ts so a test can import them - the decision itself is tested there. What is
// pinned here is the shape that must not come back: a fast path that takes an auto, or a turn with no
// mode at all, which is what the door sends.
Deno.test("the plain-chat fast path serves only a caller who asks for chat", async () => {
  const mode = await Deno.readTextFile(new URL("../ai-router/agent/turn_execution_mode.ts", import.meta.url));
  check(mode.includes('requestedExecutionMode === "chat"'), "the fast path no longer asks for an explicit chat");
  check(!mode.includes('requestedExecutionMode !== "auto"'), "the fast path takes a turn that did not ask for chat");
  check(mode.includes("plainChat && !input.internalBrainCall"), "an internal brain call would be downgraded to prose");
});
