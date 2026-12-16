import { hasPlumbing, PLAIN_FAILURE, plainReply, plainReplyAfterRead, READ_WORKED_NO_ANSWER, stripControlBlocks } from "./plumbing.ts";
import { assert, assertEquals, assertIncludes } from "../telegram-webhook/test_support.ts";

/** The sentence he actually read at 18:49, written by the model, not by our constant. */
const WHAT_HE_READ =
  "مش هقول اني عملت حاجة وانا ما نفذتش ولا أداة، الطلب ده محتاج أداة والأدوات المتاحة ما نفذتش أي خطوة عالية عليه دلوقتي، جربي تبعتيه تاني أو قولي لو تحبي نعمله بطريقة تانية.";

Deno.test("the sentence he read is caught, even though no constant wrote it", () => {
  assert(hasPlumbing(WHAT_HE_READ), "the model's own wording is plumbing too");
  assertEquals(plainReply(WHAT_HE_READ), PLAIN_FAILURE);
  assert(!plainReply(WHAT_HE_READ).includes("أداة"), "no machinery in what he reads");
});

Deno.test("an ordinary answer is not touched", () => {
  // "API" is not on the list on purpose: he is a developer and it is his own vocabulary. The words
  // that only exist inside our machinery are the ones that fire.
  const aboutHisJob = "الـ API بتاعتك بترجع نفس الرد، جرّب تبعته تاني وأنا أشوفه معاك.";
  assertEquals(plainReply(aboutHisJob), aboutHisJob, "his own vocabulary is left alone");
  const ordinary = "الميعاد بكرة الساعة سبعة وأربعين، والقطر بيوصل تسعة.";
  assertEquals(plainReply(ordinary), ordinary);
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
    assertEquals(plainReply(text), PLAIN_FAILURE, text);
  }
});

Deno.test("the plain sentence is honest and gives one way forward", () => {
  assert(PLAIN_FAILURE.includes("ما اتنفذش"), "it does not claim the work was done");
  assert(!PLAIN_FAILURE.includes("جرّب تاني"), "it promises a retry will work, which 16 Dec showed it does not");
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
  assertEquals(plainReply(price), price);
});

Deno.test("the read-worked sentence says the read worked, and is not empty", () => {
  // Every other test compares a reply to this constant, so an emptied constant passed all of them.
  // Review, 16 Dec: assert the words a person reads.
  assert(READ_WORKED_NO_ANSWER.trim().length > 0, "the person would read an empty bubble");
  assert(READ_WORKED_NO_ANSWER.includes("قريت"), `the sentence does not say the read worked: ${READ_WORKED_NO_ANSWER}`);
  assert(READ_WORKED_NO_ANSWER.includes("جرّب تسألني تاني"), `the sentence does not ask him to try again: ${READ_WORKED_NO_ANSWER}`);
  assertEquals(plainReplyAfterRead(""), READ_WORKED_NO_ANSWER);
  assertEquals(plainReplyAfterRead("الأداة رجعت: 3 رسائل"), READ_WORKED_NO_ANSWER);
});
