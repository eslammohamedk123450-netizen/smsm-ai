// supabase/functions/ai-router/agent/execution_mode_cases_test.ts
//
// Which path a message takes, asserted on the resolution and not on its inputs.
//
// The door work has 81 tests about doors and none about the switch that decides whether a message is
// answered in plain chat or handed to the loop. That switch is what a change like this can break
// quietly: a union that keeps one arm too many turns every greeting into an agent turn, and a union
// that loses an arm puts a request back in prose. Neither shows up in a test about families.
//
// `modeFor` below mirrors the call index.ts makes, line for line, so the assertion is on
// resolveRequestExecutionMode itself. It no longer passes a live-search flag: whether a sentence needs
// the web is the model's decision now, and what opens the loop for a live question is the entry list
// in _shared/tool_need.ts, which needsToolWork already carries.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { resolveRequestExecutionMode } from "../execution_mode.ts";
import { classifyIntent } from "../../_shared/intent_classifier.ts";
import { needsToolWork } from "../../_shared/tool_need.ts";
import { detectComposioMultiReadRequest, detectComposioToolkitRequestFromConversation } from "../../_shared/composio.ts";

/**
 * The same resolution index.ts performs for a public turn, with the same inputs.
 *
 * The connector flag used to be `Boolean(detectComposioToolkitRequest(text))` - the single-message
 * detector - while index.ts:1560 calls `detectComposioToolkitRequestFromConversation(intentText,
 * previousUserMessages)`. Two consequences, both measured on 18 Dec: a follow-up that names no app
 * («وهات كمان» after «شوف آخر رسالة على Gmail») was a chat turn here and an agent turn in the router,
 * and a plant that made the conversation detector return null left this file 5/5 green. The flag is
 * now the router's own expression: the conversation detector plus the multi-read detector.
 */
function modeFor(text: string, previous: string[] = []): "chat" | "agent" {
  return resolveRequestExecutionMode({
    requestedMode: "auto",
    intent: classifyIntent(text).intent,
    hasConnectorRequest: Boolean(detectComposioToolkitRequestFromConversation(text, previous))
      || detectComposioMultiReadRequest(text) !== null,
    hasAttachments: false,
    internalBrainCall: false,
    // The floor is gone, so the work list is the only thing that can say a turn needs the loop. That
    // makes this mirror stricter than index.ts, which opens the loop for every auto turn
    // (turn_execution_mode.ts, needsSkillWork: true): a sentence that fails here would still run, but a
    // sentence the work list misses is one the router cannot see the work in at all.
    needsSkillWork: needsToolWork(text),
    voiceRequest: false,
  });
}

/**
 * Greetings, opinions, thanks and plain questions. Every one of these must cost one call and no
 * tools: they are the turns the product lives on, and the union is the thing that can break them.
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

/** Requests that need work. These must reach the loop, because a skill answers them. */
const NEEDS_THE_LOOP: ReadonlyArray<string> = [
  "اشرحلي الحتة دي",
  "لخص لي الفصل التاني",
  "اقرا آخر إيميل جالي",
  "شوف مواعيدي بكرة",
  "اعمل ملف Word فيه ٣ سطور",
  "لخص لي https://example.com/article",
];

Deno.test("a greeting or an opinion is answered in plain chat", () => {
  for (const text of PLAIN_CHAT) {
    assertEquals(modeFor(text), "chat", `"${text}" must stay in plain chat`);
  }
});

Deno.test("a request that a skill answers enters the loop", () => {
  for (const text of NEEDS_THE_LOOP) {
    assertEquals(modeFor(text), "agent", `"${text}" must reach the tool loop`);
  }
});

Deno.test("the work list carries a summarise or an explain sentence without the floor", () => {
  // These two entered the loop through the family floor and not through the work list, so removing the
  // floor sent both to plain chat and a summary request was answered in prose. The words now live in
  // tool_need.ts, which is the list that decides whether the loop exists at all.
  for (const text of ["لخص لي الفصل التاني", "اشرحلي الحتة دي"]) {
    assertEquals(needsToolWork(text), true, `"${text}" is work the work list cannot see`);
    assertEquals(modeFor(text), "agent");
  }
  // And a greeting still does not open it.
  assertEquals(needsToolWork("هلا"), false);
});

Deno.test("the work list arm still carries a turn with no family behind it", () => {
  // The other direction: a sentence the work list flags and no family claims. The union keeps it in
  // the loop, which is the behaviour that predates the door and is unchanged by it.
  const text = "أنا مشغول بكرة؟";
  assertEquals(needsToolWork(text), true);
  assertEquals(modeFor(text), "agent");
});

Deno.test("a follow-up with no app in it is carried by the connector arm alone", () => {
  // The only sentences found on 18 Dec where the connector flag decides anything: the work list and
  // the floor are both silent, and the app is named in the previous turn. Every connector sentence
  // that names its app opens the loop through the other arms anyway, so this is where a detector that
  // recognises nothing, or a resolution that drops the flag, actually shows.
  for (const text of ["وهات كمان", "برضه", "كمان", "ونفس الحساب"]) {
    const previous = ["شوف آخر رسالة على Gmail"];
    assertEquals(needsToolWork(text), false, `"${text}" is supposed to carry no work of its own`);
    assertEquals(modeFor(text, previous), "agent", `"${text}" lost the connector its thread opened`);
    assertEquals(modeFor(text), "chat", `"${text}" with no thread behind it must stay in chat`);
  }
});

Deno.test("a verb form inside another word does not send a conversation to the loop", () => {
  // «اتكلمنا» carries «اتكلم» inside it, and the media list matched the fragment: «إيه رأيك في الفيلم
  // اللي اتكلمنا عنه» entered the loop with no media skill to call. The list now needs the word to
  // end where the verb ends.
  assertEquals(needsToolWork("إيه رأيك في الفيلم اللي اتكلمنا عنه"), false);
  assertEquals(modeFor("إيه رأيك في الفيلم اللي اتكلمنا عنه"), "chat");
  // The ask itself still counts.
  assertEquals(needsToolWork("اتكلم بصوت عالي"), true);
});
