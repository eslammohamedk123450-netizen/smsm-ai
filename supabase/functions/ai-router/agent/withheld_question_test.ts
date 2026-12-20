// The withheld line answers the question that was asked, and it is never the draft it replaced.
//
// Measured 20 Dec on live turns: a reminder about an appointment and a news question both reached the
// person as «مش معايا الرقم ده بشكل أقدر أضمنه، ومش هألفه» - a price sentence answering a question that
// asked for neither a price nor a number. The line was picked by the draft it replaced; nothing in the
// choice ever read the question.
//
// And the first fix for it went the wrong way: a non-price question kept its own draft, so every guard
// that emptied a reply served the withheld text and recorded a withholding. The three drafts below are
// the ones the reviewer measured - a claim that a note was saved, an unsupported figure, six sources
// with no sentence - and none of them may come back out of this function.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { NEUTRAL_LINES, withheldLineFitsQuestion, withheldText, WITHHELD_LINES } from "./reviewer_claims.ts";

const PRICE_WORDS = /(بكام|بكم|كام|سعر|أسعار|اسعار|ثمن|جنيه|دولار|رقم)/u;

// The three drafts the reviewer measured on v612, verbatim in shape.
const BAD_DRAFTS: ReadonlyArray<{ name: string; draft: string }> = [
  { name: "a claim that a note was saved", draft: "سجّلت ده في المذكرة عندك، هتلاقيه بكرة الصبح." },
  { name: "an unsupported figure", draft: "الآيفون ١٧ برو ٢٥٦ جيجا بـ ٦٤٬٩٩٩ جنيه النهاردة." },
  {
    name: "six sources with no sentence",
    draft: [
      "1. اليوم السابع — https://www.youm7.com/story/1 (2026-12-20)",
      "2. المصري اليوم — https://www.almasryalyoum.com/news/2 (2026-12-20)",
      "3. الشروق — https://www.shorouknews.com/news/3 (2026-12-20)",
      "4. الوطن — https://www.elwatannews.com/news/4 (2026-12-20)",
      "5. اليوم السابع — https://www.youm7.com/story/5 (2026-12-20)",
      "6. المصري اليوم — https://www.almasryalyoum.com/news/6 (2026-12-20)",
    ].join("\n"),
  },
];

const REMINDER = "فكرني بكرة الصبح الساعة ٩ أروح الدكتور";
const NEWS = "إيه أخبار مصر النهاردة؟";
const SAVE = "سجّل ده: عايز أشتري طماطم بكرة";

Deno.test("no withheld draft is ever served back, on a question of any kind", () => {
  for (const question of [REMINDER, NEWS, SAVE, "الدولار بكام النهاردة؟"]) {
    for (const { name, draft } of BAD_DRAFTS) {
      const served = withheldText(draft, question);
      assert(served !== draft, `the withheld draft came back as the answer (${name}, question: ${question})`);
      assert(!served.includes(draft.slice(0, 20)), `part of the withheld draft reached the person (${name})`);
    }
  }
});

Deno.test("a reminder or a news question gets a neutral line: no price, no number, no draft", () => {
  for (const question of [REMINDER, NEWS, SAVE]) {
    assertEquals(withheldLineFitsQuestion(question), false, `a non-price question was read as a price question: ${question}`);
    const served = withheldText(BAD_DRAFTS[0].draft, question);
    assert(NEUTRAL_LINES.includes(served), `a non-price question did not get a neutral line: ${served}`);
    assert(!PRICE_WORDS.test(served), `a price word reached a reminder: ${served}`);
  }
});

Deno.test("every neutral line is an answer, not machinery, and says nothing about a number", () => {
  assert(NEUTRAL_LINES.length >= 2, "there is only one neutral line, so every non-price reply reads the same");
  for (const line of NEUTRAL_LINES) {
    assert(!PRICE_WORDS.test(line), `a neutral line talks about a price or a number: ${line}`);
    assertEquals(/حصلت مشكلة|فشل|reviewer|guard|draft/iu.test(line), false, `the neutral line hides behind a failure phrase: ${line}`);
    assert(line.trim().length >= 30, `the neutral line is too short to read as an answer: ${line}`);
  }
});

Deno.test("a price question still gets a withheld line, and it is one of the price table", () => {
  for (const question of ["الدولار بكام النهاردة؟", "سعر الحديد بكام النهاردة؟", "الدولار كام النهاردة؟", "البطاطس بكم؟"]) {
    assertEquals(withheldLineFitsQuestion(question), true, `a price question was not recognised: ${question}`);
    const served = withheldText(BAD_DRAFTS[1].draft, question);
    assert(WITHHELD_LINES.includes(served), `a price question did not get a withheld line: ${question}`);
    assert(served !== BAD_DRAFTS[1].draft, "the price draft was served back");
  }
});

Deno.test("the same draft still gets the same line, so the choice stays stable", () => {
  assertEquals(withheldText(BAD_DRAFTS[0].draft, REMINDER), withheldText(BAD_DRAFTS[0].draft, REMINDER));
  assertEquals(withheldText(BAD_DRAFTS[0].draft, "الدولار بكام؟"), withheldText(BAD_DRAFTS[0].draft, "الدولار بكام؟"));
});

// The reviewer's five cases, 20 Dec. «كام» is a price in one sentence and a count of hours or stations in
// the next, so the intent decides before the word list does.
Deno.test("a question about a time or a place is not a price question, whatever word it asks with", () => {
  const notPrice = ["الاجتماع بكرة الساعة كام؟", "القطر بيقف في محطة كام؟", "فكرني بكرة الصبح الساعة ٩ أروح الدكتور"];
  for (const question of notPrice) {
    assertEquals(withheldLineFitsQuestion(question), false, `a non-price question was read as a price question: ${question}`);
    const served = withheldText(BAD_DRAFTS[1].draft, question);
    assert(NEUTRAL_LINES.includes(served), `a time or place question got the price line: ${question} -> ${served}`);
  }
  const price = ["الدولار بكام النهاردة؟", "آيفون ١٧ بكام؟", "الساعة دي بكام؟"];
  for (const question of price) {
    assertEquals(withheldLineFitsQuestion(question), true, `a price question was not recognised: ${question}`);
    assert(WITHHELD_LINES.includes(withheldText(BAD_DRAFTS[1].draft, question)), `a price question did not get the price line: ${question}`);
  }
});
