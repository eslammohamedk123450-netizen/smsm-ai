// The product blurb must never swallow a connector request.
//
// On 13 Dec «اعمل مسودة إيميل لنفسي عنوانها تجربة سولينا ومكتوب فيها …» was answered in 0.7 seconds
// with the description of the app: no model call, no tool, no draft. The word «سولينا» inside the
// draft's own subject was enough. This test pins both halves of that: the sentence does trip the
// product answer, and it does carry a gmail write intent, which is why the intent has to win.

import { assert } from "jsr:@std/assert";
import { getIdentityAnswer, getSulyProductAnswer } from "./identity_context.ts";
import { detectComposioToolkitRequest } from "./composio.ts";

const HIS_SENTENCE = "اعمل مسودة إيميل لنفسي عنوانها تجربة سولينا ومكتوب فيها: دي مسودة اختبار، مش هتبعت";

Deno.test("a draft request that names the product is still a connector write", () => {
  const intent = detectComposioToolkitRequest(HIS_SENTENCE);
  assert(intent !== null, "the sentence carried no connector intent");
  assert(intent!.toolkit === "gmail", `wrong toolkit: ${JSON.stringify(intent)}`);
  assert(intent!.intent === "write", `wrong intent: ${JSON.stringify(intent)}`);
});

Deno.test("the product answer would have answered it, which is why the intent must win", () => {
  const claimed = getIdentityAnswer(HIS_SENTENCE, null) ?? getSulyProductAnswer(HIS_SENTENCE);
  assert(claimed !== null, "the hazard is gone: the card no longer claims this sentence");
});
