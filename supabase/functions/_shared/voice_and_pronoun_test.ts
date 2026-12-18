// supabase/functions/_shared/voice_and_pronoun_test.ts
//
// Three measured failures of 17 Dec, all of them the same thing: the pronoun.
//
// 1. «مين إنتي؟» was answered with a promise she cannot keep («وأقدر أعمل أي حاجة مكانك»), which the
//    prompt still carried.
// 2. «محتاج أعرف إيه اللي بيضايقك» - her own gender, wrong, in a reply that had the rule saying she
//    speaks in the feminine already in its prompt. The rewrite that was added for it is gone on 18 Dec:
//    keyed on the sentence opening, it flipped his address too. The prompt rule carries this case now.
// 3. A draft email in his voice said «محتاجاني فيها» - her gender inside his words.
//
// The tests below run the real output path (guardChatAnswer, and the draft instruction the turn gets),
// not a list of constants: a list only covers the sentences someone remembered to add.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { guardChatAnswer } from "./egyptian_persona.ts";
import { draftInstruction } from "./draft_instruction.ts";

Deno.test("her own gender is fixed where «أنا» marks the speaker, and nowhere else", () => {
  // «أنا» is the anchor, and it is the only shape a rewrite may touch: it is her, talking about herself.
  assertEquals(guardChatAnswer("أنا محتاج أفهم أكتر."), "أنا محتاجة أفهم أكتر.");
  assertEquals(guardChatAnswer("أنا مش قادر أوصل للحل لوحدي."), "أنا مش قادرة أوصل للحل لوحدي.");
  // His gender stays his. The first two lines are the defect the sentence-opening rules made, both
  // versions of them: «محتاجة حاجة؟» from a bare «محتاج», and «محتاجة أي حاجة؟» from the narrowed
  // version that accepted any word starting with «أ». Measured on the live tree on 18 Dec.
  // The last line is her own sentence and stays masculine now: that case belongs to the prompt rule,
  // not to a rewrite that cannot tell the two apart. It is asserted unchanged so the trade is visible.
  for (const said of [
    "وإنت؟ محتاج أي حاجة؟",
    "محتاج أكتر وقت؟",
    "إنت محتاج ترتاح شوية.",
    "عشان أقدر أساعدك، محتاج أعرف إيه اللي بيضايقك بالظبط.",
  ]) {
    assertEquals(guardChatAnswer(said), said, `the wording guard rewrote a gender: ${said}`);
  }
  // A quotation is his words, and the span guard keeps it out of reach of the «أنا» rule too.
  assertEquals(guardChatAnswer("قال: «أنا محتاج وقت» وده كلامه هو."), "قال: «أنا محتاج وقت» وده كلامه هو.");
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

Deno.test("the completion law is back, and the list is not cut", async () => {
  // The reviewer caught this on fb082261: the law «مش بتقولي إنك خلصت حاجة قبل ما تخلص» was removed on
  // the argument that STATE_CLAIM_RULE covers it. It does not - that rule is about claims that a thing
  // is not connected, not available or not found, and about a promise. Asserting completion is its own
  // claim, so it comes back as behaviour, and the list keeps a first item instead of opening with «واللي».
  const { SOLINA_CHARACTER } = await import("./persona.ts");
  const { STATE_CLAIM_RULE } = await import("./state_claim_rule.ts");
  assertEquals(/مش بتتقال خلصت غير لما تخلص فعلاً/u.test(SOLINA_CHARACTER), true, "the completion law is missing from the persona");
  assertEquals(/حاجات بتعمليها[^:]*:\s*واللي/u.test(SOLINA_CHARACTER), false, "the list opens with «واللي» - its first item is gone");
  // And the rule it was said to be covered by does not mention completion at all.
  assertEquals(/خلصت|خلص/u.test(STATE_CLAIM_RULE), false, "STATE_CLAIM_RULE now covers completion - this test's premise changed");
});

Deno.test("the address rule shows a form that is his, on every shape", async () => {
  // A rule that says "address him in the masculine" with examples that read the same for both genders
  // is a rule with no example. Measured on v529 on the plain-chat path: «إيه القطاعات اللي هتركزي
  // عليها؟» - no rewrite in the tree can produce that word, so the prompt is what has to carry it.
  const { ADDRESS_RULE } = await import("./state_claim_rule.ts");
  const { SOLINA_CHARACTER } = await import("./persona.ts");
  for (const [name, text] of [["ADDRESS_RULE", ADDRESS_RULE], ["SOLINA_CHARACTER", SOLINA_CHARACTER]] as const) {
    assert(text.includes("إنت جرّبت"), `${name} has no masculine-marked address example`);
    assert(text.includes("تحب"), `${name} lost «تحب»`);
    assertEquals(text.includes("قولّي إنت"), false, `${name} is back to the neutral example «قولّي إنت»`);
    assertEquals(text.includes("«معاك»"), false, `${name} is back to the neutral example «معاك»`);
  }
  // And the default is the masculine one, not a conditional: «إلا لو قال إنه ست».
  assert(ADDRESS_RULE.includes("إلا لو قال إنه ست"), "the address rule lost its default-masculine clause");
});
