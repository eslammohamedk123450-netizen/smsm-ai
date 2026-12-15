import { hasPlumbing, PLAIN_FAILURE, stripControlBlocks } from "./plumbing.ts";
import { serveAnswer } from "./served_answer.ts";
import { assert, assertEquals, assertIncludes } from "../telegram-webhook/test_support.ts";

/** The sentence he actually read at 18:49, written by the model, not by our constant. */
const WHAT_HE_READ =
  "مش هقول اني عملت حاجة وانا ما نفذتش ولا أداة، الطلب ده محتاج أداة والأدوات المتاحة ما نفذتش أي خطوة عالية عليه دلوقتي، جربي تبعتيه تاني أو قولي لو تحبي نعمله بطريقة تانية.";

Deno.test("the sentence he read is caught, even though no constant wrote it", () => {
  assert(hasPlumbing(WHAT_HE_READ), "the model's own wording is plumbing too");
  assertEquals(serveAnswer(WHAT_HE_READ), PLAIN_FAILURE);
  assert(!serveAnswer(WHAT_HE_READ).includes("أداة"), "no machinery in what he reads");
});

Deno.test("an ordinary answer is not touched", () => {
  // "API" is not on the list on purpose: he is a developer and it is his own vocabulary. The words
  // that only exist inside our machinery are the ones that fire.
  const aboutHisJob = "الـ API بتاعتك بترجع نفس الرد، جرّب تبعته تاني وأنا أشوفه معاك.";
  assertEquals(serveAnswer(aboutHisJob), aboutHisJob, "his own vocabulary is left alone");
  const ordinary = "الميعاد بكرة الساعة سبعة وأربعين، والقطر بيوصل تسعة.";
  assertEquals(serveAnswer(ordinary), ordinary);
});

Deno.test("every plumbing word is caught, in either language", () => {
  for (
    const text of [
      "الطلب ده محتاج أداة",
      "الأدوات المتاحة ما نفذتش",
      "the provider returned an error",
      "status code 500",
      "HTTP 502 من السيرفر",
      "a tool call failed",
      "supabase returned nothing",
      "the edge function threw",
    ]
  ) {
    assertEquals(hasPlumbing(text), true, text);
    assertEquals(serveAnswer(text), PLAIN_FAILURE, text);
  }
});

Deno.test("the plain sentence is honest and gives one way forward", () => {
  assert(PLAIN_FAILURE.includes("ما اتنفذش"), "it does not claim the work was done");
  assert(PLAIN_FAILURE.includes("جرّب تاني"), "it says what he can do");
  for (const word of ["أداة", "الأدوات", "tool", "endpoint", "provider", "HTTP"]) {
    assert(!PLAIN_FAILURE.includes(word), `the plain sentence must not contain ${word}`);
  }
});

Deno.test("13 Dec 19:21: a control card never reaches a person", () => {
  const leaked = 'حجز الطاولة محتاج خطوات.\n```agent {"title":"تفعيل وضع الوكيل","message":"فعّل وضع الوكيل."}```\nبعدها اكتب ابدأ.';
  const clean = stripControlBlocks(leaked);
  assert(!clean.includes("```"), "no fence survives");
  assert(!clean.includes("تفعيل وضع الوكيل"), "no card payload survives");
  assertIncludes(clean, "حجز الطاولة محتاج خطوات");
  assertIncludes(clean, "بعدها اكتب ابدأ");
  const unclosed = 'تمام.\n```agent {"title":"x"}';
  assertEquals(stripControlBlocks(unclosed), "تمام.");
  const plain = "الميعاد بكرة الساعة سبعة.";
  assertEquals(stripControlBlocks(plain), plain);
});
Deno.test("a number that is only a price is not a status code", () => {
  const price = "الاشتراك 500 جنيه في الشهر، وبيتجدد كل أول شهر.";
  assertEquals(hasPlumbing(price), false, "a price is not a failure code");
  assertEquals(serveAnswer(price), price);
});
