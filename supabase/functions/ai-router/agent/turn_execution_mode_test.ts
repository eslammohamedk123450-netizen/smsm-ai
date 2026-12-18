import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { chooseTurnExecutionMode, isShortContinuation } from "./turn_execution_mode.ts";

const base = {
  chatWorkCall: false,
  plainChat: true,
  internalBrainCall: false,
  intent: "chat" as const,
  hasConnectorRequest: false,
  hasAttachments: false,
  latestUserMessage: "انت مين؟",
  previousUserMessages: [] as string[],
};

Deno.test("an explicit chat request stays chat", () => {
  assertEquals(chooseTurnExecutionMode({ ...base, requestedMode: "chat" }), "chat");
});

Deno.test("a handed-off work turn runs the agent path even when plain chat is on", () => {
  assertEquals(chooseTurnExecutionMode({ ...base, chatWorkCall: true }), "agent");
});

Deno.test("auto is a request for the router to decide, not a chat", () => {
  // 17 Dec: every door turn said auto and was answered on chat, so the model never saw a tool.
  assertEquals(chooseTurnExecutionMode({ ...base, requestedMode: "auto", latestUserMessage: "لخص لي الفصل التاني" }), "agent");
  assertEquals(chooseTurnExecutionMode({ ...base, requestedMode: "auto" }), "chat");
});

Deno.test("skill work is the union of the two lists, and a family the words open brings the loop", () => {
  // Under auto, which is the only mode where these lists decide anything: a caller who asks for chat
  // gets chat, and that guard is tested above.
  assertEquals(chooseTurnExecutionMode({ ...base, requestedMode: "auto", latestUserMessage: "لخص لي الفصل التاني" }), "agent");
  assertEquals(chooseTurnExecutionMode({ ...base, requestedMode: "auto", latestUserMessage: "أنا مشغول بكرة؟" }), "agent");
  // Neither list sees this one, so auto stays chat.
  assertEquals(chooseTurnExecutionMode({ ...base, requestedMode: "auto", latestUserMessage: "انت مين؟" }), "chat");
});

Deno.test("a short follow-up stays in the thread it belongs to", () => {
  assert(isShortContinuation("طيب كمّل"));
  assertEquals(isShortContinuation("اشرح لي الفرق بين الاتنين بالتفصيل الممل"), false);
  assertEquals(
    chooseTurnExecutionMode({ ...base, requestedMode: "auto", latestUserMessage: "طيب كمّل", previousUserMessages: ["لخص لي الفصل التاني"] }),
    "agent",
  );
  // And the same follow-up with nothing work-like behind it stays in chat.
  assertEquals(
    chooseTurnExecutionMode({ ...base, requestedMode: "auto", latestUserMessage: "طيب كمّل", previousUserMessages: ["انت مين؟"] }),
    "chat",
  );
});

Deno.test("a request for a recording is answered in chat, whatever else is true", () => {
  assertEquals(chooseTurnExecutionMode({ ...base, latestUserMessage: "قولي إيه أخبار النهاردة بصوتك" }), "chat");
});
