import { NOTHING_TO_SAY, serveAnswer, serveAnswerDetailed } from "./served_answer.ts";
import { PLAIN_FAILURE, READ_WORKED_NO_ANSWER } from "./plumbing.ts";
import { assert, assertEquals } from "../telegram-webhook/test_support.ts";

// The picture he was told had failed, at 14 Dec: the image branch composed this answer and the exit
// filter threw it away because our own signed storage URL contains the word "supabase". The file was
// in his library while he read «ما اتنفذش». A URL is an address, not prose.
const PICTURE_ANSWER =
  "اتفضل الصورة 🖼️\n\n![الصورة](https://abcdefgh.supabase.co/storage/v1/object/sign/suly-media/u1/skills/chat/x/logo.png?token=abc)";

Deno.test("a picture answer carrying our own storage URL is served untouched", () => {
  assertEquals(serveAnswer(PICTURE_ANSWER), PICTURE_ANSWER);
});

Deno.test("a sentence about our machinery is removed and the answer around it survives", () => {
  const answer = "معلش، الأداة رجعت فاضية. فتّشت في درايف ومفيش فيه ملفات بالاسم ده.";
  const served = serveAnswerDetailed(answer);
  assertEquals(served.dropped.length, 1);
  assert(served.dropped[0].includes("الأداة"), "the dropped unit names the machinery");
  assertEquals(served.text, "فتّشت في درايف ومفيش فيه ملفات بالاسم ده.");
  assert(served.text !== PLAIN_FAILURE, "the answer was not replaced");
});

Deno.test("a sentinel the prompt invited is removed, and the sentence after it survives", () => {
  const answer =
    "NO USABLE SOURCE: the search tool returned nothing usable for this question. مش لاقي رقم حديث أقدر أأكد عليه.";
  const served = serveAnswerDetailed(answer);
  assertEquals(served.dropped.length, 1);
  assertEquals(served.text, "مش لاقي رقم حديث أقدر أأكد عليه.");
});

Deno.test("an answer that is only a sentinel says there was nothing to say, not that something failed", () => {
  assertEquals(
    serveAnswer("NO USABLE SOURCE: the search tool returned nothing usable for this question."),
    NOTHING_TO_SAY,
  );
  assert(String(NOTHING_TO_SAY) !== String(PLAIN_FAILURE), "an empty search is not a failure");
});

Deno.test("an answer that is only machinery keeps the failure sentence, and the read sentence after a read", () => {
  const only = "الأدوات المتاحة ما نفذتش أي خطوة عليه دلوقتي.";
  assertEquals(serveAnswer(only), PLAIN_FAILURE);
  assertEquals(serveAnswer(only, { readWorked: true }), READ_WORKED_NO_ANSWER);
});

Deno.test("his own data is never censored, even when it names our machinery", () => {
  const answer = "آخر إيميل:\n- «Verify Edge Function deployment artifacts»\nمن GitHub، النهاردة الصبح.";
  assertEquals(serveAnswer(answer), answer);
});

Deno.test("a clean answer is returned exactly as composed, newlines and all", () => {
  const answer = "تمام، عملت الحاجة.\n\n- أول حاجة\n- تاني حاجة";
  const served = serveAnswerDetailed(answer);
  assertEquals(served.text, answer);
  assertEquals(served.dropped, []);
});
