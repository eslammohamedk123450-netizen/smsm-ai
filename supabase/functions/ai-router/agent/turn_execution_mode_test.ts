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

Deno.test("auto is a request for the router to decide, and it decides the loop", () => {
  // 17 Dec: every door turn said auto and was answered on chat, so the model never saw a tool.
  assertEquals(chooseTurnExecutionMode({ ...base, requestedMode: "auto", latestUserMessage: "لخص لي الفصل التاني" }), "agent");
  // 20 Dec: it decided chat for a turn whose words matched nothing, and that turn had no tool on its
  // surface. The loop opens for every auto turn now, and the model decides whether it needs one.
  assertEquals(chooseTurnExecutionMode({ ...base, requestedMode: "auto" }), "agent");
});

Deno.test("no word list decides the loop any more", () => {
  // The two lists and the follow-up rule used to be the gate. Measured on dev, 20 Dec: «مين فاز في
  // ماتش الأهلي امبارح» and «الدولار بكام النهاردة» matched neither list, so the turn ran as chat and
  // the skill surface came out empty - the model could not have called anything. Every message below
  // enters the loop now, including the one that needs nothing, and the model answers without a tool.
  for (const said of ["لخص لي الفصل التاني", "أنا مشغول بكرة؟", "انت مين؟", "مين فاز في ماتش الأهلي امبارح", "الدولار بكام النهاردة"]) {
    assertEquals(
      chooseTurnExecutionMode({ ...base, requestedMode: "auto", latestUserMessage: said }),
      "agent",
      `the loop did not open for ${said}`,
    );
  }
  // What still keeps a turn in chat, and it is not a word list: the caller asking for chat, and a
  // request for a recording.
  assertEquals(chooseTurnExecutionMode({ ...base, requestedMode: "chat", latestUserMessage: "مين فاز في ماتش الأهلي امبارح" }), "chat");
});

Deno.test("a short follow-up stays in the thread it belongs to", () => {
  assert(isShortContinuation("طيب كمّل"));
  assertEquals(isShortContinuation("اشرح لي الفرق بين الاتنين بالتفصيل الممل"), false);
  assertEquals(
    chooseTurnExecutionMode({ ...base, requestedMode: "auto", latestUserMessage: "طيب كمّل", previousUserMessages: ["لخص لي الفصل التاني"] }),
    "agent",
  );
  // The same follow-up after a turn that needed nothing enters the loop too now: the follow-up rule
  // stopped deciding the mode on 20 Dec, and `isShortContinuation` above is kept because the
  // conversation surface still reads it.
  assertEquals(
    chooseTurnExecutionMode({ ...base, requestedMode: "auto", latestUserMessage: "طيب كمّل", previousUserMessages: ["انت مين؟"] }),
    "agent",
  );
});

Deno.test("a request for a recording is answered in chat, whatever else is true", () => {
  assertEquals(chooseTurnExecutionMode({ ...base, latestUserMessage: "قولي إيه أخبار النهاردة بصوتك" }), "chat");
});
