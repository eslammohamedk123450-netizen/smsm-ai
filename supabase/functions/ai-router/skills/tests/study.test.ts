// Study family. Each mode has its own floor for how much text it can work from, and the flashcard
// mode has to survive a model that answers with prose instead of JSON.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";

const LONG = "الخلية هي وحدة البناء الأساسية في الكائن الحي، وتحتوي على غشاء بلازمي وسيتوبلازم ونواة تحمل المادة الوراثية. " +
  "تقوم الميتوكوندريا بإنتاج الطاقة، بينما يقوم الشبك الإندوبلازمي بتصنيع البروتينات ونقلها داخل الخلية.";

Deno.test("study.summary: summarises a real text and refuses a fragment", async () => {
  const short = stubCtx();
  const refused = await runSkill("study.summary", { text: "الخلية" }, short.ctx);
  assertEquals(refused.ok, false);
  assertEquals(refused.refused, "too_short");
  assertEquals(short.capture.calls, 0);

  const { ctx, capture } = stubCtx("الفكرة العامة: الخلية وحدة البناء.");
  const result = await runSkill("study.summary", { text: LONG }, ctx);
  assertEquals(result.ok, true, result.text);
  assertEquals(capture.users[0], LONG);
  assert(capture.systems[0].includes("استند إلى النص الذي أعطاه المستخدم وحده"), "the study rule is missing");
});

Deno.test("study.flashcards: numbers the cards it parsed and refuses prose", async () => {
  const { ctx } = stubCtx('{"cards":[{"q":"ما وحدة بناء الكائن الحي؟","a":"الخلية"},{"q":"ما وظيفة الميتوكوندريا؟","a":"إنتاج الطاقة"}]}');
  const result = await runSkill("study.flashcards", { text: LONG }, ctx);
  assertEquals(result.ok, true, result.text);
  assertEquals((result.data as { cards: unknown[] }).cards.length, 2);
  assert(result.text.includes("1. ما وحدة بناء الكائن الحي؟"), result.text);

  const prose = stubCtx("سأشرح لك الخلية في نقاط.");
  const refused = await runSkill("study.flashcards", { text: LONG }, prose.ctx);
  assertEquals(refused.ok, false);
  assertEquals(refused.refused, "no_cards");
});

Deno.test("study.quiz: builds questions only from a long enough text", async () => {
  const { ctx, capture } = stubCtx("1) سؤال\nأ) ...\n\nالإجابات\n1) أ");
  const result = await runSkill("study.quiz", { text: LONG, count: 5 }, ctx);
  assertEquals(result.ok, true, result.text);
  assert(capture.systems[0].includes("5 سؤالاً"), "the requested question count did not reach the prompt");
  const short = await runSkill("study.quiz", { text: "الخلية" }, stubCtx().ctx);
  assertEquals(short.refused, "too_short");
});

Deno.test("study.explain: explains an idea, and refuses an empty one", async () => {
  const { ctx } = stubCtx("الخلية مثل مصنع صغير.");
  const result = await runSkill("study.explain", { text: "ما هي الخلية؟", level: "ابتدائي" }, ctx);
  assertEquals(result.ok, true);
  assertEquals(result.text, "الخلية مثل مصنع صغير.");
  const empty = await runSkill("study.explain", { text: "  " }, stubCtx().ctx);
  assertEquals(empty.ok, false);
  assertEquals(empty.refused, "too_short");
});

Deno.test("study.plan: needs topics, and passes the days and hours it was given", async () => {
  const empty = await runSkill("study.plan", { topics: "  " }, stubCtx().ctx);
  assertEquals(empty.ok, false);
  assertEquals(empty.refused, "no_topics");

  const { ctx, capture } = stubCtx("اليوم ١: مراجعة");
  const result = await runSkill("study.plan", { topics: "الخلية والوراثة", days: 4, hours: 3 }, ctx);
  assertEquals(result.ok, true);
  assert(capture.users[0].includes("الأيام: 4"), capture.users[0]);
  assert(capture.users[0].includes("ساعات اليوم: 3"), capture.users[0]);
});
