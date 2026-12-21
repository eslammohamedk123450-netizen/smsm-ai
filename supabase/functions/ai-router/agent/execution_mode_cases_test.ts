// supabase/functions/ai-router/agent/execution_mode_cases_test.ts
//
// Which path a message takes, asserted through the function index.ts actually calls.
//
// This file used to compute its own inputs: `resolveRequestExecutionMode` with
// `needsSkillWork: needsToolWork(text) || floorFamilies(text).length > 0`. On 21 Dec the floor went
// and the mirror was left green about a decision the router no longer makes - index.ts calls
// `chooseTurnExecutionMode`, which opens the loop for every auto turn - and a test that computes its
// own inputs is testing itself. So it calls the real switch now, and pins the two paths that exist:
//
//   * auto, and no mode at all, open the loop whatever the sentence says: the loop carries the door,
//     and the model decides whether it needs a tool;
//   * a caller who asks for chat gets chat, and a request for a recording is answered in words.
//
// The work list (`_shared/tool_need.ts`) is still asserted here, because it is no longer the switch
// but it is still the guard: a turn it calls work, that completes with no tool step, is refused.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { chooseTurnExecutionMode } from "./turn_execution_mode.ts";
import { classifyIntent } from "../../_shared/intent_classifier.ts";
import { needsToolWork } from "../../_shared/tool_need.ts";
import { detectComposioMultiReadRequest, detectComposioToolkitRequestFromConversation } from "../../_shared/composio.ts";

/**
 * The same call index.ts makes, with the same inputs.
 *
 * It is `chooseTurnExecutionMode`, not a hand-built input to `resolveRequestExecutionMode`: the
 * version of this file that built the input itself stayed green while the router decided the opposite,
 * which is the failure this file exists to prevent.
 */
function modeFor(text: string, previous: string[] = [], requestedMode: "auto" | "chat" | "agent" | undefined = "auto"): "chat" | "agent" {
  return chooseTurnExecutionMode({
    requestedMode,
    chatWorkCall: false,
    plainChat: true,
    internalBrainCall: false,
    intent: classifyIntent(text).intent,
    hasConnectorRequest: Boolean(detectComposioToolkitRequestFromConversation(text, previous))
      || detectComposioMultiReadRequest(text) !== null,
    hasAttachments: false,
    latestUserMessage: text,
    previousUserMessages: previous,
  });
}

/**
 * Greetings, opinions, thanks and plain questions. Every one of these is answered without a tool, and
 * none of them may cost more than one call.
 */
const PLAIN_CHAT: ReadonlyArray<string> = [
  "ازيك عامل ايه النهاردة",
  "صباح الخير يا صاحبي",
  "احكيلي نكتة",
  "مين رئيس مصر",
  "شكرا",
  "تمام",
  "إيه رأيك في الفيلم اللي اتكلمنا عنه",
  "good morning",
  "tell me a joke",
  "who is the president of egypt",
  "thanks",
  "ok",
];

/** Requests that a skill answers. These reach the loop, and the model picks the skill there. */
const NEEDS_THE_LOOP: ReadonlyArray<string> = [
  "اشرحلي الحتة دي",
  "لخص لي الفصل التاني",
  "اقرا آخر إيميل جالي",
  "شوف مواعيدي بكرة",
  "اعمل ملف Word فيه ٣ سطور",
  "لخص لي https://example.com/article",
];

Deno.test("auto opens the loop for a greeting and for a request alike", () => {
  // 20 Dec: the loop opened only for sentences a word list recognised, and «مين فاز في ماتش الأهلي
  // امبارح» was answered in prose with no tool on the surface at all. The loop opens for every auto
  // turn now; what a greeting costs is one surface and one answer, which is what it cost before.
  for (const text of [...PLAIN_CHAT, ...NEEDS_THE_LOOP]) {
    assertEquals(modeFor(text), "agent", `"${text}" did not enter the loop`);
  }
  // No mode at all is the same request as auto: absence is not a caller asking for chat.
  for (const text of PLAIN_CHAT) {
    assertEquals(modeFor(text, [], undefined), "agent", `"${text}" was sent to chat because no mode was sent`);
  }
});

Deno.test("a caller who asks for chat gets chat, whatever the sentence says", () => {
  // This is what the plain-chat list was always describing: the caller asked for a quick reply. It is
  // not a claim that the router would have answered these in prose on its own.
  for (const text of PLAIN_CHAT) {
    assertEquals(modeFor(text, [], "chat"), "chat", `"${text}" ignored the caller's chat request`);
  }
  // Even a request a skill answers: the caller's mode is theirs to set.
  assertEquals(modeFor("لخص لي الفصل التاني", [], "chat"), "chat");
});

Deno.test("a request for a recording is answered in chat", () => {
  // The answer is spoken, so it must be words: sent to the loop it became a tool step, the step failed,
  // and the failure was read out loud.
  assertEquals(modeFor("ابعتلي صوتك"), "chat");
  assertEquals(modeFor("قوليها بصوت"), "chat");
});

Deno.test("a handed-off work turn runs the agent path", () => {
  // A plain turn that handed its work off is not a plain turn any more.
  assertEquals(chooseTurnExecutionMode({
    requestedMode: "chat",
    chatWorkCall: true,
    plainChat: true,
    internalBrainCall: false,
    intent: "chat",
    hasConnectorRequest: false,
    hasAttachments: false,
    latestUserMessage: "اعمل الملف",
    previousUserMessages: [],
  }), "agent");
});

Deno.test("the work list still decides what must not be answered without a tool", () => {
  // Not the switch any more, but the guard: a turn this list calls work that completes with no tool
  // step is refused instead of standing as a result. «لخص لي» and «اشرحلي» were missing from it, which
  // is how removing the floor sent a summary request to plain chat.
  for (const text of NEEDS_THE_LOOP) {
    assertEquals(needsToolWork(text), true, `"${text}" is work the work list cannot see`);
  }
  // The phrases, not the bare verb: a plain explanation is an answer, not work. «لخص الفاتورة دي» is
  // work, but for the other reason - it names an invoice, which the reading family owns.
  for (const text of ["هلا", "ازيك عامل ايه النهاردة", "اشرح الفرق بين TCP وUDP"]) {
    assertEquals(needsToolWork(text), false, `"${text}" is not work`);
  }
  assert(needsToolWork("اشرحلي الحتة دي"), "the attached-pronoun form is the ask");
});
