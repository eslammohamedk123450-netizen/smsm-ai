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

Deno.test("no word list knows the follow-ups, which is why the rule cannot be a word list", () => {
  for (const said of FOLLOW_UPS) {
    assertEquals(needsWork(said), false, `a list now knows ${said}, so this test no longer proves the point`);
  }
});

Deno.test("a follow-up keeps the surface the previous turn opened", () => {
  for (const said of FOLLOW_UPS) {
    assertEquals(keepsToolSurface(said, [MAIL_REQUEST]), true, `the follow-up ${said} fell back to plain chat`);
  }
});

Deno.test("the surface follows the conversation, not the first message of it", () => {
  // Still the same thread one message later.
  assertEquals(keepsToolSurface("ومين اللي بعت التاني؟", [MAIL_REQUEST, "شكراً"]), true);
  // Two messages after it, the mailbox is no longer what this conversation is about.
  assertEquals(keepsToolSurface("ومين اللي بعت التاني؟", [MAIL_REQUEST, "شكراً", "تمام"]), false);
  // And a conversation that never used a tool stays in chat.
  assertEquals(keepsToolSurface("احكيلي نكتة", ["صباح الخير", "شكراً"]), false);
});

Deno.test("a message that needs work on its own still enters the loop with no history", () => {
  assertEquals(keepsToolSurface(MAIL_REQUEST), true);
  assertEquals(keepsToolSurface("احكيلي نكتة"), false);
});

Deno.test("the cost is named: a greeting after a tool turn keeps the surface", () => {
  // One extra model call, and the loop answers it. This is the trade the rule makes, held here so
  // nobody later reads it as a bug.
  assertEquals(keepsToolSurface("تمام", [MAIL_REQUEST]), true);
});
