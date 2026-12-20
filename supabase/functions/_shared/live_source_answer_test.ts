// The failure sentence answers the question that was asked.
//
// Measured 20 Dec on a fresh account with no memory: «سعر آيفون ١٧ برو كام النهاردة؟» ran two searches
// with the right queries, the turn ended as a live-source ending, and the person read «مش قادرة أشوف
// المواعيد الحية» - an answer about appointment times to a question about a price. The topic was lost
// at the end of the turn, not in the search.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { liveSourceAnswer, NEUTRAL_SOURCE_ANSWER, PRICE_SOURCE_ANSWER, TRAIN_SOURCE_ANSWER } from "./turn_failure.ts";

const APPOINTMENT_WORDS = /مواعيد|ميعاد/u;
const PRICE_WORDS = /سعر|بكام|جنيه|دولار/u;

Deno.test("a price question that found no source does not hear about appointments", () => {
  for (const question of ["سعر آيفون ١٧ برو كام النهاردة؟", "الدولار بكام النهاردة؟", "سعر الحديد النهاردة"]) {
    const answer = liveSourceAnswer(question);
    assertEquals(answer, PRICE_SOURCE_ANSWER, `a price question got another sentence: ${question}`);
    assertEquals(APPOINTMENT_WORDS.test(answer), false, `an appointment word reached a price question: ${answer}`);
    assert(PRICE_WORDS.test(answer), "the sentence does not say that no price could be reached");
  }
});

Deno.test("a question that named no topic gets a sentence that names none", () => {
  const answer = liveSourceAnswer("إيه اللي حصل في الموضوع ده؟");
  assertEquals(answer, NEUTRAL_SOURCE_ANSWER);
  assertEquals(APPOINTMENT_WORDS.test(answer), false, `an appointment word reached a general question: ${answer}`);
  assertEquals(PRICE_WORDS.test(answer), false, `a price word reached a general question: ${answer}`);
});

Deno.test("the train question keeps its own sentence with the official page", () => {
  assertEquals(liveSourceAnswer("عايز أعرف ميعاد القطار بكرة"), TRAIN_SOURCE_ANSWER);
  assertEquals(liveSourceAnswer("ميعاد القطر من القاهرة"), TRAIN_SOURCE_ANSWER);
});

Deno.test("a reminder is not read as a price question", () => {
  const answer = liveSourceAnswer("فكرني بكرة الصبح الساعة ٩ أروح الدكتور");
  assertEquals(answer, NEUTRAL_SOURCE_ANSWER, "a reminder got the price sentence");
});
