/**
 * The thread block reaches the prompt the model reads.
 *
 * Measured 17-20 Dec: a fact he stated in one conversation was dropped when the same words appeared
 * in another conversation's last message, because the writer had seen them in a block it was not told
 * about. The fix reads the recent threads and puts them in the prompt. These tests hold the block's
 * shape, its place after memory, and that it lands inside the system message the model receives -
 * with the persona still first, character for character.
 */
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildMinimalChatBody, composePromptBlock, MINIMAL_CHAT_PERSONA } from "./minimal_chat.ts";
import { buildThreadBlock } from "../_shared/thread_context.ts";
import type { AgentInput } from "./agent.ts";

function input(overrides: Partial<AgentInput> = {}): AgentInput {
  return {
    userId: "u1",
    userEmail: null,
    conversationId: "c1",
    userMessageId: null,
    history: [{ role: "user", content: "ازيك" }, { role: "assistant", content: "أهلاً بيك" }],
    message: "عامل ايه النهاردة",
    ...overrides,
  } as AgentInput;
}

const THREAD_ROWS = [
  { conversationId: "c2", title: "الشغل", lastMessage: "الفاتورة بقت جاهزة" },
  { conversationId: "c1", title: "البيت", lastMessage: "الجزمتين وصلوا" },
];

Deno.test("one conversation is not a thread block: it needs two to say anything", () => {
  assertEquals(buildThreadBlock([THREAD_ROWS[0]], "c1"), null);
  const block = buildThreadBlock(THREAD_ROWS, "c1");
  assert(block !== null);
  assert(block!.includes("الفاتورة بقت جاهزة"));
  assert(block!.includes("(المحادثة دي)"));
});

Deno.test("memory comes first and the thread block after it", () => {
  assertEquals(composePromptBlock(null, null), null);
  assertEquals(composePromptBlock("MEMORY", null), "MEMORY");
  assertEquals(composePromptBlock(null, "THREADS"), "THREADS");
  assertEquals(composePromptBlock("MEMORY", "THREADS"), "MEMORY\n\nTHREADS");
});

Deno.test("the model's system message carries the thread block, after the persona and the memory", () => {
  const block = buildThreadBlock(THREAD_ROWS, "c1");
  assert(block !== null);
  const body = buildMinimalChatBody(input(), composePromptBlock("MEMORY-BLOCK", block), null);
  const system = body.messages[0];
  assertEquals(system.role, "system");
  const content = typeof system.content === "string"
    ? system.content
    : system.content.map((part) => (part.type === "text" ? part.text : "")).join("");
  assert(content.startsWith(MINIMAL_CHAT_PERSONA), "the persona must stay first");
  const personaAt = content.indexOf(MINIMAL_CHAT_PERSONA);
  const memoryAt = content.indexOf("MEMORY-BLOCK");
  const threadsAt = content.indexOf("الفاتورة بقت جاهزة");
  assert(personaAt === 0 && memoryAt > personaAt && threadsAt > memoryAt, "persona, then memory, then the thread block");
});

Deno.test("a turn with no thread block is the body it was before", () => {
  const withNothing = buildMinimalChatBody(input(), composePromptBlock(null, null), null);
  const plain = buildMinimalChatBody(input());
  assertEquals(withNothing.messages[0].content, plain.messages[0].content);
});
