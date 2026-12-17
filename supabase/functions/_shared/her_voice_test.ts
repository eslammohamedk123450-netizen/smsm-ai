// supabase/functions/_shared/her_voice_test.ts
//
// The sentences she says about herself, checked as a list rather than one by one.
//
// On 17 Dec the sentence written for a reminder that could not be made was «مش قادر أظبطلك تذكير» - a
// man talking about himself, in the first line a person would read. One sentence was fixed; the list is
// what stops the next one, because every canned sentence in the product is written by hand and none of
// them is read by a test for its own voice.
//
// Two properties, and both are cheap to check on a constant:
//   - no promise: a sentence that says she cannot do a thing must not promise it in another clause;
//   - no masculine self-reference: she is one woman, and «قادر»/«محتاج»/«متأكد» without the ة is a man.
//
// A stem is masculine only when nothing follows it inside the word, so «قادرة» and «محتاجة» pass: the
// check is on the word, not on the letters.

import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { NO_REMINDER_ROW_SENTENCE, findReminderPromise, sensitivePasteReply, unrunActionReply } from "./action_claims.ts";
import { PRICE_NO_LINKED_SOURCE_SENTENCE, unreadableFileSentence } from "./price_answer.ts";
import { EMPTY_ANSWER_SENTENCE } from "./egyptian_persona.ts";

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

/** The masculine form of a stem, when the word it sits in is not made feminine by what follows it. */
function masculineSelfReference(sentence: string): string | null {
  for (const stem of MASCULINE_STEMS) {
    const pattern = new RegExp(`(?:^|[\\s،.:؛!؟«»"'])?${stem}(?![\\u0621-\\u064a])`, "u");
    const found = pattern.exec(sentence);
    if (found) return found[0].trim();
  }
  return null;
}

Deno.test("every sentence she says about herself is hers: no promise, no masculine form", () => {
  const sentences: Array<[string, string]> = [
    ["a reminder she could not make", NO_REMINDER_ROW_SENTENCE],
    ["a price with no source", PRICE_NO_LINKED_SOURCE_SENTENCE],
    ["an action she did not take", unrunActionReply()],
    ["a request for his secrets", sensitivePasteReply()],
    ["a reply that came back empty", EMPTY_ANSWER_SENTENCE],
  ];
  for (const [what, sentence] of sentences) {
    assert(sentence.trim().length > 0, `empty sentence: ${what}`);
    assert(findReminderPromise(sentence) === null, `a promise in the sentence for ${what}: ${sentence}`);
    const masculine = masculineSelfReference(sentence);
    assert(masculine === null, `a masculine form for ${what}: «${masculine}» in ${sentence}`);
  }
});

/**
 * The sentences that are masculine today, found by this list on 17 Dec and reported to the owner with
 * the rest. They are pinned here, not asserted clean: the day one of them is reworded this test fails,
 * and the failure is the reminder to move it into the list above. Changing the words is the owner's.
 */
Deno.test("the masculine sentences still shipping are the ones on the list, and no others", () => {
  const pending: Array<[string, string]> = [
    ["a file she could not read", unreadableFileSentence()],
    ["a file she could not read, named", unreadableFileSentence("فاتورة ديسمبر.pdf")],
  ];
  for (const [what, sentence] of pending) {
    const masculine = masculineSelfReference(sentence);
    assert(masculine !== null, `reworded, so move it to the list above: ${what} -> ${sentence}`);
    assert(sentence.includes(masculine as string), `the form moved: ${what}`);
  }
});

Deno.test("the check itself sees the sentence this test was written for", () => {
  // A list that cannot fail proves nothing: the first version of the reminder sentence was exactly this.
  assert(masculineSelfReference("مش قادر أظبطلك تذكير دلوقتي.") !== null, "the masculine form was not seen");
  assert(masculineSelfReference("معلش، مقدرتش أظبط التذكير دلوقتي.") === null, "the feminine form was flagged");
  assert(masculineSelfReference("مش قادرة أقرا الملف.") === null, "the feminine form was flagged");
  assert(masculineSelfReference("محتاجة أعرف الوقت.") === null, "the feminine form was flagged");
  assert(masculineSelfReference("محتاج أعرف الوقت.") !== null, "the masculine form was not seen");
  assert(findReminderPromise("هقولك بعد عشر دقايق تذكير.") !== null, "the promise was not seen");
  assert(findReminderPromise("ابعتلي تاني بعد شوية.") === null, "an invitation was read as a promise");
});
