import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { parseReviewerVerdict } from "./review_verdict.ts";

Deno.test("the required verdict object is read, fenced or bare", () => {
  assertEquals(parseReviewerVerdict('{"verdict":"approved","feedback":"سليم"}'), { verdict: "approved", feedback: "سليم" });
  assertEquals(parseReviewerVerdict('```json\n{"verdict":"retry","feedback":"ناقص رقم"}\n```'), { verdict: "retry", feedback: "ناقص رقم" });
});

Deno.test("a reviewer that answers prose gives no verdict instead of a silent approval", () => {
  // The live shape: a small model answers in sentences, the old parse threw, the attempt was
  // recorded as failed, and the draft shipped as if it had been approved.
  assertEquals(parseReviewerVerdict("الإجابة كويسة ومفيش فيها مشاكل."), null);
});

Deno.test("JSON of the wrong shape is not a verdict", () => {
  assertEquals(parseReviewerVerdict('{"result":"ok"}'), null);
  assertEquals(parseReviewerVerdict('{"verdict":"maybe"}'), null);
  assertEquals(parseReviewerVerdict('["approved"]'), null);
  assertEquals(parseReviewerVerdict('{"verdict":"approved"}')?.feedback, "");
});
