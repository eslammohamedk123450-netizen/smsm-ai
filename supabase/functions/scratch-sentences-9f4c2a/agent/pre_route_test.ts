// agent/pre_route_test.ts
//
// The module is now two things: the one fact a message carries without any reading (a link), and the
// guard that refuses an answer about a page that was not read. Every routing decision that used to
// live here has left - the document route, the picture route, the page-reference route, and on 15 Dec
// the deterministic link answer with the two hints that selected it. What is asserted here is what
// remains, and the fact that a sentence no longer has to be recognised for anything to work.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { firstUrl, guardPageClaims, lastUrlInContext, normalizeForMatch, pageReadFailedReply, quotedSpans, ungroundedSpans, wantsLinkRead } from "./pre_route.ts";

Deno.test("a link is the one thing read without a model, and everything else is nothing", () => {
  assertEquals(wantsLinkRead("لخص لي https://openai.com/news"), "https://openai.com/news");
  assertEquals(wantsLinkRead("https://openai.com/news"), "https://openai.com/news");
  assertEquals(wantsLinkRead("summarize https://example.com/post"), "https://example.com/post");
  // No link, nothing: a file request, a picture request, a page phrase and a headline question are
  // all the model's now, and this module says nothing about any of them.
  assertEquals(wantsLinkRead("اعمل لي ملف Word فيه مقال عن فوائد المشي الصباحي"), null);
  assertEquals(wantsLinkRead("اعمل لي صورة قطة بتشرب قهوة"), null);
  assertEquals(wantsLinkRead("إيه أول عنوان خبر في الصفحة دي؟"), null);
  assertEquals(wantsLinkRead("كمل اللي فوق"), null);
  assertEquals(wantsLinkRead("إزاي أطبخ رز؟"), null);
});

Deno.test("the link is trimmed of trailing punctuation", () => {
  assertEquals(firstUrl("شوف https://example.com/a."), "https://example.com/a");
  assertEquals(firstUrl("(https://example.com/b)"), "https://example.com/b");
  assertEquals(firstUrl("مفيش رابط هنا"), null);
});

Deno.test("the newest link in the conversation wins", () => {
  assertEquals(lastUrlInContext("https://a.example/1 ثم https://b.example/2."), "https://b.example/2");
  assertEquals(lastUrlInContext("no links"), null);
});

Deno.test("a read that returned empty is replaced whole: no page content, and it says the read failed", () => {
  // What the model would have written from memory. None of it may survive.
  const invented = "أخبار OpenAI اليوم: أعلنت الشركة عن نموذج جديد وشراكات مع عدة بنوك، وأكدت أن الإيرادات تضاعفت.";
  const guarded = guardPageClaims(invented, { url: "https://openai.com/news", readOk: false });
  assertEquals(guarded, pageReadFailedReply("https://openai.com/news", true));
  for (const fragment of ["نموذج جديد", "شراكات", "الإيرادات"]) {
    assertEquals(guarded.includes(fragment), false, `invented content survived: ${fragment}`);
  }
  assert(guarded.includes("https://openai.com/news"));
  assert(guarded.includes("مقدرتش أفتح"));
  assert(guarded.includes("ذاكرتي"));
});

Deno.test("an empty read with an empty reply is still the failure sentence", () => {
  const guarded = guardPageClaims("", { url: "https://example.com/x", readOk: false });
  assertEquals(guarded.includes("مقدرتش أفتح"), true);
});

Deno.test("a real read keeps the summary, and a turn with no link is left alone", () => {
  const summary = "الصفحة عن أخبار الشركة.\n\nالمصدر: https://openai.com/news";
  assertEquals(guardPageClaims(summary, { url: "https://openai.com/news", readOk: true }), summary);
  assertEquals(guardPageClaims("إزاي أطبخ رز", { url: null, readOk: false }), "إزاي أطبخ رز");
});

Deno.test("the English failure sentence exists for a turn written in English", () => {
  const words = pageReadFailedReply("https://example.com/x", false);
  assert(words.includes("could not open"));
  assert(words.includes("invention"));
});

Deno.test("a read that claims success but came back empty is treated as a failed read", () => {
  const guarded = guardPageClaims("", { url: "https://example.com/x", readOk: true, arabic: true });
  assertEquals(guarded, pageReadFailedReply("https://example.com/x", true));
});

Deno.test("a quoted headline that is not on the page replaces the whole answer", () => {
  // The deterministic headline answer is gone, and this is what replaced it: the model may answer a
  // headline question now, and any quote it writes has to be on the page it read.
  const page = "أخبار الاقتصاد\nالذهب يتراجع مع صعود الدولار\nتقرير عن الأسواق";
  const invented = "أول عنوان في الصفحة: «الذهب يسجل أعلى مستوى في شهر»\n\nالمصدر: https://example.com/news";
  assertEquals(ungroundedSpans(invented, page).length, 1);
  assertEquals(guardPageClaims(invented, { url: "https://example.com/news", readOk: true, pageText: page }), pageReadFailedReply("https://example.com/news", true));
  assertEquals(quotedSpans(invented), ["الذهب يسجل أعلى مستوى في شهر"]);
});

Deno.test("a headline that is on the page survives the guard, whatever its spelling", () => {
  // The page writes it with a hamza and a diacritic; the answer quotes it without them.
  const page = "أخبار الاقتصاد\nالذَّهب يسجل أعلى مستوى في شهر\nتقرير عن الأسواق";
  const answer = "أول عنوان في الصفحة: «الذهب يسجل أعلى مستوى في شهر»\n\nالمصدر: https://example.com/news";
  assertEquals(ungroundedSpans(answer, page), []);
  assertEquals(guardPageClaims(answer, { url: "https://example.com/news", readOk: true, pageText: page }), answer);
  assertEquals(normalizeForMatch("الذَّهب"), normalizeForMatch("الذهب"));
});

Deno.test("a one-word quote is a word, not a headline, and it does not trip the guard", () => {
  const page = "تقرير عن الأسواق";
  const answer = "الخبر بيتكلم عن «الأسواق» بشكل عام";
  assertEquals(ungroundedSpans(answer, page), []);
});
