// The withheld line answers the question that was asked, not the reason the draft was withheld.
//
// Measured 20 Dec on live turns: a reminder about an appointment and a news question both reached the
// person as «مش معايا الرقم ده بشكل أقدر أضمنه، ومش هألفه» - a price sentence answering a question that
// asked for neither a price nor a number. The line was chosen by the draft it replaced; nothing in the
// choice ever read the question.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { withheldLineFitsQuestion, withheldText, WITHHELD_LINES } from "./reviewer_claims.ts";

const PRICE_WORDS = /(بكام|سعر|أسعار|اسعار|ثمن|جنيه|دولار)/u;
const draft = "هو ده الرد اللي كان هيتحبس، وفيه تفاصيل السؤال نفسه.";

Deno.test("a reminder keeps its own draft: no price sentence is put in its place", () => {
  const question = "فكرني بكرة الصبح الساعة ٩ أروح الدكتور";
  assertEquals(withheldLineFitsQuestion(question), false, "a reminder is not a price question");
  const served = withheldText(draft, question);
  assertEquals(served, draft, "the draft was replaced by a prepared line on a reminder");
  assert(!PRICE_WORDS.test(served), `a price word reached a reminder: ${served}`);
});

Deno.test("a news question keeps its own draft", () => {
  const question = "إيه أخبار مصر النهاردة؟";
  assertEquals(withheldLineFitsQuestion(question), false, "news is not a price question");
  assertEquals(withheldText(draft, question), draft, "the draft was replaced on a news question");
});

Deno.test("a price question still gets a withheld line, and it is one of the table", () => {
  const question = "الدولار بكام النهاردة؟";
  assertEquals(withheldLineFitsQuestion(question), true, "a price question was not recognised");
  const served = withheldText(draft, question);
  assert(WITHHELD_LINES.includes(served), "a price question did not get a withheld line");
});

Deno.test("the same draft still gets the same line, so the choice stays stable", () => {
  const question = "سعر الحديد بكام النهاردة؟";
  assertEquals(withheldText(draft, question), withheldText(draft, question));
});
