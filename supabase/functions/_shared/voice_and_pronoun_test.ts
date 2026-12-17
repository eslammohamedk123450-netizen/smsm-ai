// supabase/functions/_shared/voice_and_pronoun_test.ts
//
// Three measured failures of 17 Dec, all of them the same thing: the pronoun.
//
// 1. «مين إنتي؟» was answered with a promise she cannot keep («وأقدر أعمل أي حاجة مكانك»), which the
//    prompt still carried.
// 2. «محتاج أعرف إيه اللي بيضايقك» - her own gender, wrong, in a reply that had the rule saying she
//    speaks in the feminine already in its prompt.
// 3. A draft email in his voice said «محتاجاني فيها» - her gender inside his words.
//
// The tests below run the real output path (guardChatAnswer, and the draft instruction the turn gets),
// not a list of constants: a list only covers the sentences someone remembered to add.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { guardChatAnswer } from "./egyptian_persona.ts";
import { draftInstruction } from "./draft_instruction.ts";

Deno.test("her own words about herself are hers", () => {
  // The exact reply the live door served, and its neighbours.
  assertEquals(
    guardChatAnswer("عشان أقدر أساعدك، محتاج أعرف إيه اللي بيضايقك بالظبط."),
    "عشان أقدر أساعدك، محتاجة أعرف إيه اللي بيضايقك بالظبط.",
  );
  assertEquals(guardChatAnswer("أنا محتاج أفهم أكتر."), "أنا محتاجة أفهم أكتر.");
  assertEquals(guardChatAnswer("مش قادر أوصل للحل لوحدي."), "مش قادرة أوصل للحل لوحدي.");
  // His gender stays his, and a quotation is nobody's to change.
  assertEquals(guardChatAnswer("إنت محتاج ترتاح شوية."), "إنت محتاج ترتاح شوية.");
  assertEquals(guardChatAnswer("قال: «محتاج وقت» وده كلامه هو."), "قال: «محتاج وقت» وده كلامه هو.");
});

Deno.test("a draft in his voice takes his gender", () => {
  // The rule the turn gets, on the real instruction path.
  const instruction = draftInstruction();
  assert(instruction.includes("بصيغة اللي هو - مذكر"), `the draft instruction lost his gender: ${instruction}`);
  assert(instruction.includes("«محتاج»، «قادر»، «متأكد»"), "the shapes that slipped are not named");
  // And it still says the draft is his voice and that she did not send it.
  assert(instruction.includes("بصوته هو"), "the draft is no longer his voice");
  assert(instruction.includes("وما تقوليش إنك بعتّيها"), "the send rule left the draft instruction");
});
