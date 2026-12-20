// supabase/functions/ai-router/agent/conversation_surface_test.ts
//
// The second question of a conversation, which is where the connector work of 15 Dec leaked.
//
// Every sentence below is one a person sends in the same thread as a mailbox request, and every one
// of them measures as "needs no work" against both word lists. Before this rule they were answered
// in plain chat, which has no tools: the first answer could be a real read with a sender and a
// subject, and the follow-up was prose. The assertion is on the resolution, not on the words.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { keepsToolSurface, needsWork } from "./conversation_surface.ts";

const MAIL_REQUEST = "عايز أعرف آخر بريد إلكتروني جالي إيه؟ من مين؟";

/** The follow-ups. None of them names an app, a family or a continuation word. */
const FOLLOW_UPS = [
  "ومين اللي بعت التاني؟",
  "ومين اللي بعته؟",
  "افتح الأول",
  "قولي هو قال ايه في التاني",
];

Deno.test("the first question of a mailbox conversation needs work", () => {
  assertEquals(needsWork(MAIL_REQUEST), true, "the request that opens the mailbox no longer enters the loop");
});

Deno.test("a follow-up the word lists never knew enters the loop too", () => {
  // This used to assert `false`: the point was that no list knows these sentences, so a list could
  // never be the rule. On 20 Dec the rule stopped being a list at all - every turn enters the loop -
  // so the assertion flipped. The sentences are unchanged, and they are the reason the flip is safe.
  for (const said of FOLLOW_UPS) {
    assertEquals(needsWork(said), true, `the loop closed on a follow-up: ${said}`);
  }
});

Deno.test("a follow-up keeps the surface the previous turn opened", () => {
  for (const said of FOLLOW_UPS) {
    assertEquals(keepsToolSurface(said, [MAIL_REQUEST]), true, `the follow-up ${said} fell back to plain chat`);
  }
});

Deno.test("the surface no longer follows the conversation, because it is always there", () => {
  // The three cases below are the ones this test used to separate: same thread, two messages later,
  // and a conversation that never used a tool. All three keep the surface now, because the surface is
  // the skill menu on every turn. What changed is not the conversation rule - it is that there is no
  // conversation rule left to get wrong.
  assertEquals(keepsToolSurface("ومين اللي بعت التاني؟", [MAIL_REQUEST, "شكراً"]), true);
  assertEquals(keepsToolSurface("ومين اللي بعت التاني؟", [MAIL_REQUEST, "شكراً", "تمام"]), true);
  assertEquals(keepsToolSurface("احكيلي نكتة", ["صباح الخير", "شكراً"]), true);
});

Deno.test("a message that needs nothing enters the loop too, and answers without a tool", () => {
  assertEquals(keepsToolSurface(MAIL_REQUEST), true);
  // Was false. The loop opens so the model can decide; whether it calls a tool is the model's answer,
  // not this function's.
  assertEquals(keepsToolSurface("احكيلي نكتة"), true);
});

Deno.test("the cost is named: a greeting after a tool turn keeps the surface", () => {
  // One extra model call, and the loop answers it. This is the trade the rule makes, held here so
  // nobody later reads it as a bug.
  assertEquals(keepsToolSurface("تمام", [MAIL_REQUEST]), true);
});
