import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  buildMinimalChatBody,
  isDirectPathEligible,
  MINIMAL_CHAT_PERSONA,
  userContentFor,
} from "./minimal_chat.ts";
import { routerMessage, type AgentInput } from "./agent.ts";

// Moving files and pictures onto the direct path, pinned from both sides: the plain chat turn must be
// the exact body it was before, and a turn that carries a picture or a file must reach the model with
// that picture or that file in it.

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

Deno.test("a plain chat turn builds the same body it built before media existed", () => {
  const body = buildMinimalChatBody(input());
  assertEquals(body.messages[0].content, MINIMAL_CHAT_PERSONA);
  // String content, not a parts array: the shape the lane measured and the cache reads.
  assertEquals(typeof body.messages.at(-1)!.content, "string");
  assertEquals(body.messages.at(-1)!.content, "عامل ايه النهاردة");
  assertEquals(body.messages.length, 4);
});

Deno.test("a picture reaches the model as the picture, and the words stay his words", () => {
  const dataUrl = "data:image/jpeg;base64,AAAA";
  const turn = input({ message: "الصورة دي", media: { kind: "photo", dataUrl, mimeType: "image/jpeg" } });
  assertEquals(isDirectPathEligible(turn), true, "a picture turn must take the direct path");
  const content = buildMinimalChatBody(turn).messages.at(-1)!.content;
  assert(Array.isArray(content), "a picture turn must send content parts");
  assertEquals(content[0], { type: "text", text: "الصورة دي" });
  assertEquals(content[1], { type: "image_url", image_url: { url: dataUrl } });
});

Deno.test("a picture with no caption is still a turn", () => {
  const turn = input({
    message: "",
    media: { kind: "photo", dataUrl: "data:image/jpeg;base64,AAAA", mimeType: "image/jpeg" },
  });
  assertEquals(isDirectPathEligible(turn), true);
  const content = userContentFor(turn);
  assert(Array.isArray(content));
  assertEquals(content[0], { type: "text", text: "" });
});

Deno.test("a file's text reaches the model under the same envelope the router reads", () => {
  const turn = input({
    message: "الملف ده",
    media: { kind: "document", name: "notes.md", text: "سطر أول\nسطر تاني" },
  });
  assertEquals(isDirectPathEligible(turn), true, "a file turn must take the direct path");
  const content = buildMinimalChatBody(turn).messages.at(-1)!.content;
  assert(typeof content === "string");
  assert(content.includes('<<solina-file name="notes.md">>'), content);
  assert(content.includes("سطر تاني"), content);
  // And the router path is handed the same envelope, so a turn that still needs it changes nothing.
  assertEquals(routerMessage(turn), content);
});

Deno.test("a file with no words of his own is still a turn, and an empty turn is not", () => {
  assertEquals(
    isDirectPathEligible(input({
      message: "",
      media: { kind: "document", name: "notes.md", text: "سطر" },
    })),
    true,
  );
  // Nothing sent at all is not a conversation: no words, no picture, no file.
  assertEquals(isDirectPathEligible(input({ message: "" })), false);
  assertEquals(isDirectPathEligible(input({ message: "   " })), false);
});

Deno.test("the turns that were never the direct path's still are not, media or not", () => {
  const media = { kind: "photo", dataUrl: "data:image/jpeg;base64,AAAA", mimeType: "image/jpeg" } as const;
  // A command, a voice turn and an explicit agent run keep the router path exactly as it was.
  assertEquals(isDirectPathEligible(input({ message: "/start" })), false);
  assertEquals(isDirectPathEligible(input({ message: "شوف دي", voiceTurn: true, media })), false);
  assertEquals(isDirectPathEligible(input({ message: "شوف دي", executionMode: "agent", media })), false);
});

Deno.test("a file with no text travels as its facts, never as an empty envelope", () => {
  const turn = input({
    message: "",
    media: { kind: "document", name: "كتاب إدارة الأعمال.pdf", text: "", reason: "no_text_layer" },
  });
  assertEquals(isDirectPathEligible(turn), true);
  const content = userContentFor(turn);
  assert(typeof content === "string");
  assert(content.includes("كتاب إدارة الأعمال.pdf"), content);
  assert(content.includes("0 حرف"), content);
  assert(!content.includes("<<solina-file"), content);
  // And the router path is handed the same facts, not an empty envelope it would write down as nothing.
  assertEquals(routerMessage(turn), content);
});
