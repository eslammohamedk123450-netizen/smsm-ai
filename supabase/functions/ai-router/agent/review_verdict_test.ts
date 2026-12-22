import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { parseReviewerVerdict } from "./review_verdict.ts";

Deno.test("the required verdict object is read, fenced or bare", () => {
  // 22 Dec: `criterion` is required by the schema now, so the parsed shape carries it. The behaviour the
  // test guards - a bare object and a fenced one are both read - is unchanged.
  assertEquals(parseReviewerVerdict('{"verdict":"approved","feedback":"سليم"}'), { verdict: "approved", feedback: "سليم", criterion: null });
  assertEquals(parseReviewerVerdict('```json\n{"verdict":"retry","feedback":"ناقص رقم"}\n```'), { verdict: "retry", feedback: "ناقص رقم", criterion: null });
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

Deno.test("a verdict after a sentence is still a verdict", () => {
  // The live shape: a small model opens with its own sentence and prints the object after it. The
  // reply answers the contract, and rejecting it cost a review call and a key strike for a preamble.
  assertEquals(
    parseReviewerVerdict('المراجعة خلصت.\n{"verdict":"approved","feedback":"الأرقام متطابقة"}'),
    { verdict: "approved", feedback: "الأرقام متطابقة", criterion: null },
  );
  assertEquals(
    parseReviewerVerdict('Here is my review:\n```json\n{"verdict":"retry","feedback":"date is stale"}\n```\nThat is all.'),
    { verdict: "retry", feedback: "date is stale", criterion: null },
  );
});

Deno.test("the last verdict in the reply wins, because that is the conclusion", () => {
  const reply = 'I first thought {"verdict":"retry","feedback":"maybe"} but on reading the evidence {"verdict":"approved","feedback":"الأرقام من الصفوف"}';
  assertEquals(parseReviewerVerdict(reply)?.verdict, "approved");
});

Deno.test("a reply cut before its verdict gives no verdict", () => {
  // A truncation must not read as an approval: the guard cuts on a sentence boundary, so the object
  // can be missing while the text still looks like an answer.
  assertEquals(parseReviewerVerdict('المراجعة: الإجابة {"verdict":"approved","feedb'), null);
  assertEquals(parseReviewerVerdict(""), null);
  assertEquals(parseReviewerVerdict('{"verdict":"approved"'), null);
});
