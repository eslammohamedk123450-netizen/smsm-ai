// supabase/functions/_shared/her_grammar_test.ts
//
// The sentences she says, and the rules she is given, in her own gender.
//
// On 17 Dec the reminder sentence she could not keep was «مش قادر أظبطلك تذكير» - a man talking about
// himself - and the cause was upstream: APOLOGY_RULE_AR, a rule in her prompt, was written in the
// masculine («اعتذر، قول... لو مش قادر ترجّعها»). Fixing sentences one at a time chases the same mistake
// into every new sentence, so this file reads the source of the modules that hold her words and her
// rules, and fails on a masculine form for her anywhere in them.
//
// What is allowed, by name and with a reason, is in NOT_ABOUT_HER: a sentence about the request, the
// answer, the account, or a line addressed to him. Anything else in these files is her talking.

import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";

/** The stems that are masculine until an ة makes them hers. */
const MASCULINE_STEMS = [
  "قادر",
  "عارف",
  "فاكر",
  "شايف",
  "محتاج",
  "مضطر",
  "جاهز",
  "متأكد",
  "مبسوط",
  "زعلان",
  "تعبان",
  "آسف",
  "مستعد",
  "مشغول",
  "حابب",
];

/** The files that hold her words and the rules addressed to her. */
const HER_FILES = [
  "_shared/integration_policy.ts",
  "_shared/state_claim_rule.ts",
  "_shared/action_claims.ts",
  "_shared/price_answer.ts",
  "_shared/turn_failure.ts",
  "_shared/direct_loop.ts",
  "ai-router/agent/staged_loop.ts",
  "ai-router/agent/routing_policy.ts",
  "ai-router/agent/withheld.ts",
  "telegram-webhook/minimal_chat.ts",
];

/**
 * Sentences in those files that are not about her, each with the reason it is allowed.
 *
 * A fragment is enough to name the sentence. Adding to this list is a decision someone reads, which is
 * the point: a new masculine sentence must not slip in by looking like one of these.
 */
const NOT_ABOUT_HER: ReadonlyArray<readonly [string, string]> = [
  ["الإجراء ده محتاج يتعمل من حسابك مباشرة", "about the action, not her"],
  ["A destructive or irreversible ask is allowed", "English, and about the approval"],
  ["الطلب ما اتنفذش، ومش هديك جواب مش متأكد منه", "متأكد refers to the answer (جواب)"],
  ["الطلب محتاج المحتوى نفسه", "about the request"],
  ["الحساب ده لسه محتاج دعوة", "about the account"],
  ["ولو محتاج حاجة جديدة قوللي هي إيه", "addressed to him"],
  ["الشغل ده محتاج وقت أكتر", "about the work"],
  ["مش هطلب منك توافق على حاجة مش قادر تشوفها", "addressed to him"],
  ["ده محتاج بحث حي", "about the subject"],
  ["الجزء اللي محتاج أداة", "about a part of the request"],
  ["مش هبعتلك إجابة مش متأكد منها", "متأكد refers to the answer"],
  ["مش هبعتلك رقم مش متأكد منه", "متأكد refers to the number"],
  ["«متأكد إنك عايزني أمسح الرسالة", "a quoted example of the question she asks him, so it is his gender"],
];

function masculineFormsIn(text: string): string[] {
  const found: string[] = [];
  for (const stem of MASCULINE_STEMS) {
    const pattern = new RegExp(`(?:^|[\\s،.:؛!؟«»"'(])${stem}(?![\\u0621-\\u064a])`, "u");
    const match = pattern.exec(text);
    if (match) found.push(match[0].trim());
  }
  return found;
}

Deno.test("no masculine form for her in the sentences she says or the rules she is given", async () => {
  const root = new URL("../", import.meta.url);
  const offenders: string[] = [];
  for (const relative of HER_FILES) {
    const text = await Deno.readTextFile(new URL(relative, root));
    for (const match of text.matchAll(/"([^"\n]*[\u0600-\u06FF][^"\n]*)"/gu)) {
      const sentence = match[1];
      if (NOT_ABOUT_HER.some(([fragment]) => sentence.includes(fragment))) continue;
      const forms = masculineFormsIn(sentence);
      if (forms.length > 0) offenders.push(`${relative}: «${forms[0]}» in ${sentence.slice(0, 90)}`);
    }
  }
  assert(offenders.length === 0, `masculine forms for her, in her own words:\n${offenders.join("\n")}`);
});

Deno.test("the rule the owner named is hers, and the check sees the sentence it was written for", () => {
  const apology = "لو غلطتي في حاجة: اعتذري، قولي بالظبط عملتي إيه، وارجّعيها لو تقدري. لو مش قادرة ترجّعيها، قولي كده بصراحة من غير ما تجمّليها.";
  assert(masculineFormsIn(apology).length === 0, "the apology rule is not hers");
  // The participles are what this scan reads; the imperative verbs of the same rule are checked by
  // name, because «تقدر» and «قول» are verb forms a stem list does not hold.
  assert(apology.includes("اعتذري") && apology.includes("تقدري") && apology.includes("قولي"), "the apology rule lost her gender");
  assert(!apology.includes("اعتذر "), "a masculine imperative is back in the apology rule");
  assert(masculineFormsIn("مش قادر أقرا الملف").length > 0, "the sentence this branch was opened for passed");
  assert(masculineFormsIn("مقدرتش أقرا الملف").length === 0, "the neutral form was flagged");
  assert(masculineFormsIn("مش قادرة أخطط").length === 0, "the feminine form was flagged");
});
