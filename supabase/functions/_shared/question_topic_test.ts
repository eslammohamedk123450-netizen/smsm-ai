// One classification for every sentence chosen by the question.
//
// Measured 20 Dec: the same question got two verdicts from two paths. «الاجتماع بكرة الساعة كام؟» was a
// plain question to the withheld line and a price question to the live-source sentence, because the
// word list existed twice. A second copy is how a rule and its exception drift apart.

import { assertEquals } from "jsr:@std/assert@1";
import { questionTopic } from "./question_topic.ts";
import { liveSourceAnswer, NEUTRAL_SOURCE_ANSWER, PRICE_SOURCE_ANSWER, TRAIN_SOURCE_ANSWER } from "./turn_failure.ts";
import { withheldLineFitsQuestion } from "../ai-router/agent/reviewer_claims.ts";

const TIME_AND_PLACE = ["الاجتماع بكرة الساعة كام؟", "فكرني بكرة الساعة كام؟", "المكتب فين؟"];
// A station question is a train question, and the train sentence names the official page: what matters
// is that it is not the price sentence.
const STATION = "القطر بيقف في محطة كام؟";
const PRICE = ["الدولار بكام النهاردة؟", "آيفون ١٧ بكام؟", "الساعة دي بكام؟", "عندي ٥٠٠ جنيه أعمل بيهم إيه؟"];

Deno.test("a time or a place is not a price, on both paths at once", () => {
  for (const question of TIME_AND_PLACE) {
    assertEquals(questionTopic(question), "time_or_place", question);
    assertEquals(withheldLineFitsQuestion(question), false, `the withheld line reads a time question as a price: ${question}`);
    assertEquals(liveSourceAnswer(question), NEUTRAL_SOURCE_ANSWER, `the live-source sentence reads a time question as a price: ${question}`);
  }
});

Deno.test("a price is a price, on both paths at once", () => {
  assertEquals(liveSourceAnswer(STATION), TRAIN_SOURCE_ANSWER);
  for (const question of PRICE) {
    assertEquals(questionTopic(question), "price", question);
    assertEquals(withheldLineFitsQuestion(question), true, `the withheld line misses a price question: ${question}`);
    assertEquals(liveSourceAnswer(question), PRICE_SOURCE_ANSWER, `the live-source sentence misses a price question: ${question}`);
  }
});

Deno.test("the same question cannot get two verdicts", () => {
  // The measured contradiction: one path said plain, the other said price.
  const question = "فكرني بكرة الساعة كام؟";
  assertEquals(withheldLineFitsQuestion(question) === (liveSourceAnswer(question) === PRICE_SOURCE_ANSWER), true);
});
