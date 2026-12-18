// supabase/functions/ai-router/agent/turn_guards_test.ts
//
// The reply stage does not describe a surface it cannot see.
//
// Measured 18 Dec on v570: «مش قادر أبعت الإيميل فعلياً من هنا، ومفيش عندي أداة إرسال متاحة في الخطوة
// دي» - on a turn where 22 gmail tools were offered, send_message and create_draft among them. The
// planner sees the surface; the reply model does not. So a sentence about which tools exist is
// invented, and the old policy line («state that exact operational reason») asked it for one.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";


Deno.test("the reply stage is told not to speak about the tools it cannot see", async () => {
  // 18 Dec: «مش قادر أبعت الإيميل... ومفيش عندي أداة إرسال متاحة في الخطوة دي» with 22 gmail tools
  // offered. The reply model never sees the surface, so the sentence was invented - and the old
  // policy line («state that exact operational reason») invited it.
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  const at = source.indexOf("Execution mode: AGENT.");
  assert(at > 0, "the agent mode policy is gone");
  const policy = source.slice(at, at + 1200);
  assertEquals(policy.includes("state that exact operational reason"), false, "the policy still asks for a reason the reply cannot know");
  assert(/Never say anything about which tools you have or do not have/u.test(policy), "the policy does not forbid claims about the surface");
});
