import { plainChatEnabled } from "./plain_chat.ts";
import { applyEgyptianPersona } from "./egyptian_persona.ts";
import { EGYPTIAN_PERSONA_MARKER } from "./egyptian_persona.ts";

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

Deno.test("the switch is wired: nothing that reads a word runs on a plain turn", async () => {
  // The body test proves what the model receives; this proves nothing else gets a look at his
  // sentence on the way there. Both matter: a switch that is defined and not wired is the shape of
  // every guard that never fired.
  const source = await Deno.readTextFile(new URL("../ai-router/index.ts", import.meta.url));
  const wired = [
    "const plainChat = plainChatEnabled();",
    "plainChat ? null : detectComposioToolkitRequestFromConversation",
    "plainChat ? [] : detectComposioMultiReadRequest",
    // Not `plainChat ? "chat"`: an internal brain call carries an agent job and must keep the
    // agent path resolveRequestExecutionMode gives it. Caught in review on 15 Dec - the switch as
    // written would have downgraded every brain worker to prose.
    "plainChat && !internalBrainCall",
    // And an auto - or no mode at all, which is what the door sends - is a request to decide, so the fast
    // path must not take it: on 17 Dec every door turn was answered on chat with no tool on its surface.
    // Pinned as the guard itself rather than the whole expression, because pinning the expression is what
    // made this test red on a change that kept every property it names.
    'requestedExecutionMode === "chat" ? "chat"',
    "internalBrainCall || plainChat",
  ];
  for (const needle of wired) check(source.includes(needle), `the switch is not wired at: ${needle}`);
});
