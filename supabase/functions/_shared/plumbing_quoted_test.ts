// A plumbing word inside «...» is his own data, not us narrating.
//
// 13 Dec: a composed answer listed three messages and one subject read «Verify Edge Function
// deployment artifacts». hasPlumbing matched the subject, the read filter dropped the only
// sentence, and he was told the read worked but the answer could not be written.
import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { hasPlumbing, READ_WORKED_NO_ANSWER } from "./plumbing.ts";
import { serveAnswer } from "./served_answer.ts";

const COMPOSED =
  "عندك 3 رسائل: من a <a@b.c> بعنوان «[smsm-ai] Run failed: Verify Edge Function deployment artifacts» بتاريخ 2026-12-13.";

Deno.test("a subject that names a tool is quoted data, not narration", () => {
  assert(!hasPlumbing(COMPOSED), "the quoted subject was read as narration");
  assert(serveAnswer(COMPOSED, { readWorked: true }) === COMPOSED, "the answer was replaced by the empty-read sentence");
  assert(serveAnswer(COMPOSED, { readWorked: true }) !== READ_WORKED_NO_ANSWER);
});

Deno.test("narration outside the quotes is still caught", () => {
  assert(hasPlumbing("الأداة رجعت ٣ رسائل."), "an unquoted narration of the tool slipped through");
  assert(hasPlumbing("The endpoint returned 500."), "an unquoted endpoint sentence slipped through");
});
