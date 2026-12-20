// The three exits that failed a live twenty-turn round on 13 Dec, tested on the exact strings a
// person read. Each test feeds the real reply through the real filter; a string existing in a
// prompt is not evidence that the reply a person reads changed.

import { assert, assertEquals } from "jsr:@std/assert";
import { EMPTY_REPLY, fixCodeSwitch, guardLoadExcuse, plainReply, plainReplyAfterRead, READ_WORKED_NO_ANSWER } from "./plumbing.ts";
import { distillTurnMemory } from "./account_memory.ts";
import { companyAnswer, creatorAnswer } from "./company_profile.ts";
import { LIVE_SOURCE_ANSWER, liveSourceAnswer, NEUTRAL_SOURCE_ANSWER, OWNED_SENTENCES, PRESSURE_ANSWER, sentenceForCode } from "./turn_failure.ts";

const FOUNDER_FULL_NAME = "إسلام محمد البدوي";

Deno.test("an empty reply becomes a sentence, never silence", () => {
  assertEquals(plainReply(""), EMPTY_REPLY);
  assertEquals(plainReply("   \n  "), EMPTY_REPLY);
  assertEquals(plainReply(undefined as unknown as string), EMPTY_REPLY);
});

Deno.test("an English word inside an Arabic sentence is replaced", () => {
  const whatHeRead = "جوجل درايف لسه مش متوصّل بحسابي، فمش able أفتحه دلوقتي.";
  const fixed = plainReply(whatHeRead);
  assert(!/\bable\b/.test(fixed), `still code-switched: ${fixed}`);
  assert(fixed.includes("قادرة"), `the word did not land in Arabic: ${fixed}`);
});

Deno.test("a brand and a link are left alone", () => {
  const reply = "جوجل ميل متصل، وبعتلك على https://suly.cloud بالتفاصيل.";
  assertEquals(plainReply(reply), reply);
  assertEquals(fixCodeSwitch("Gmail بتاعك موصول"), "Gmail بتاعك موصول");
});

Deno.test("a request for information is not stored as a fact about him", () => {
  // The exact turn that came back as an invented memory: he never asked about a train.
  assertEquals(distillTurnMemory({ request: "عايز أعرف ميعاد القطار بكرة", answer: "", didWork: false }), null);
  assertEquals(distillTurnMemory({ request: "عايز أعرف أسعار الباقات", answer: "", didWork: false }), null);
  assertEquals(distillTurnMemory({ request: "فكرني إيه اللي قلتلك عليه امبارح", answer: "", didWork: false }), null);
});

Deno.test("a durable statement about him is still stored", () => {
  const kept = distillTurnMemory({ request: "أنا ساكن في طنطا", answer: "", didWork: false });
  assert(kept !== null, "a plain fact about him stopped being remembered");
  assertEquals(kept!.content, "أنا ساكن في طنطا");
});

Deno.test("the company answer never recites his full name or the product list", () => {
  const answer = companyAnswer();
  assert(!answer.includes(FOUNDER_FULL_NAME), `the full name is back: ${answer}`);
  assert(answer.includes("إسلام"), `the founder is not named at all: ${answer}`);
  assert(!answer.includes("https://suly.cloud"), `the site link is recited: ${answer}`);
  assert(!answer.includes("رفيق"), `the product list is recited: ${answer}`);
});

Deno.test("who made it names the founder as إسلام محمد, not the three-part record", () => {
  // This test used to demand the first name only. Nobody asked for that: the form he asked to be
  // shown as is «اسلام محمد» (5 Dec), and the same file's companyAnswer already uses it. The third
  // name is the part that must never come back - it is the record read aloud that the persona rules
  // forbid - and the name must not vanish either, which is the other way this can break.
  const answer = creatorAnswer();
  assert(!answer.includes(FOUNDER_FULL_NAME), `the full name is back: ${answer}`);
  assert(!answer.includes("البدوي"), `the third name is back: ${answer}`);
  assert(answer.includes("إسلام محمد"), `the founder must be named as إسلام محمد: ${answer}`);
});

Deno.test("a live-source question refuses, will not guess, and offers what it can do", () => {
  // 20 Dec, the owner's instruction: the appointments sentence left the table, so no path can pull it
  // out of OWNED_SENTENCES. The sentence is chosen by the question now, and this asks the neutral one,
  // which is what a question that named no topic gets.
  const sentence = liveSourceAnswer("إيه اللي حصل في الموضوع ده");
  assertEquals(sentence, NEUTRAL_SOURCE_ANSWER);
  assert(sentence.includes("مش هخترع"), "it stopped saying it will not guess");
  assert(sentence.includes("المصادر الرسمية"), "the offer disappeared");
  assert(!sentence.includes("هبحثلك"), "it promised a search plain chat cannot do");
  assertEquals(OWNED_SENTENCES.live_source_unavailable, undefined, "the appointments sentence is still in the table");
  assert(!Object.values(OWNED_SENTENCES).includes(LIVE_SOURCE_ANSWER), "the appointments sentence can still be pulled from the table");
});

Deno.test("a completed turn never delivers a load excuse", () => {
  // The exact reply a completed turn produced for the train question on 13 Dec.
  const whatHeRead = "في ضغط على الخدمة دلوقتي، جرّب تاني بعد شوية.";
  // 20 Dec: this filter has no question, so it cannot know the topic. It used to answer with the
  // appointments sentence whatever was asked; it uses the sentence that names no topic.
  assertEquals(guardLoadExcuse(whatHeRead), NEUTRAL_SOURCE_ANSWER);
  assertEquals(NEUTRAL_SOURCE_ANSWER.includes("مواعيد"), false);
  const ordinary = "تصبح على خير، نوم هادي.";
  assertEquals(guardLoadExcuse(ordinary), ordinary);
  const longer = "الخدمة كانت في ضغط قبل كده، بس دلوقتي تمام.";
  assertEquals(guardLoadExcuse(longer), longer);
});

Deno.test("a real read keeps its answer, and loses only the sentence that narrates the tool", () => {
  const whatSheWrote = "لقيت رسالة من نون (support@noon.com) بعنوان «شكراً لطلبك من نون» بتاريخ 15 نوفمبر 2026. الأداة رجعت 3 رسائل من نفس المرسل.";
  const forHim = plainReplyAfterRead(whatSheWrote);
  assert(forHim.includes("نون"), `the real answer was thrown away: ${forHim}`);
  assert(forHim.includes("15 نوفمبر"), `the date was thrown away: ${forHim}`);
  assert(!forHim.includes("الأداة"), `machinery reached him: ${forHim}`);
  assert(!forHim.includes("حصلت مشكلة"), `a turn that worked was reported as broken: ${forHim}`);
});

Deno.test("a reply that is nothing but machinery becomes the honest sentence", () => {
  assertEquals(plainReplyAfterRead("الأداة رجعت 3 رسائل."), READ_WORKED_NO_ANSWER);
  assertEquals(plainReplyAfterRead(""), READ_WORKED_NO_ANSWER);
  assert(READ_WORKED_NO_ANSWER.includes("قريت من الحساب"), READ_WORKED_NO_ANSWER);
  assert(!READ_WORKED_NO_ANSWER.includes("حصلت مشكلة"), READ_WORKED_NO_ANSWER);
});
