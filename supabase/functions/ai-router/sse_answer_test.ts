/**
 * A streamed answer is the same answer a JSON client gets.
 *
 * The app's own streaming client reads these events directly and has no handler behind it, so this
 * exit is the only place the guards can run for a streamed turn. Telegram never showed the gap
 * because the bot runs its own pass before sending; the app had nothing.
 *
 * These tests read the stream the way the client does: build the response, read the body, and check
 * the chunk event a person's screen would paint.
 */
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { sseTextResponse } from "./sse_answer.ts";

const HIS_WORDS = "اصل المشروع واقف عند حتة معينة";

async function bodyOf(text: string, hisMessage = HIS_WORDS): Promise<string> {
  return await sseTextResponse(text, { request_id: "r-1" }, undefined, [], {
    hisMessage,
    hisWords: hisMessage,
  }).text();
}

Deno.test("a streamed answer carries the guards, not only the model's warmth", async () => {
  const body = await bodyOf("أنا سولينا، مساعدتك. المشروع واقف عند خطوة الاختبار.");
  assert(body.includes("المشروع واقف عند خطوة الاختبار"), `the answer is in the stream: ${body}`);
  assertEquals(body.includes("أنا سولينا"), false, `an unasked introduction left as a stream: ${body}`);
});

Deno.test("a streamed answer is not a brief when he greeted her", async () => {
  const body = await bodyOf("مسا الفل، إيه اللي تحب نشتغل عليه النهاردة؟", "مسا الفل ي حبي");
  assertEquals(/نشتغل على/.test(body), false, `a brief was streamed: ${body}`);
  assert(body.includes("حبي"), `the endearment is answered: ${body}`);
});

Deno.test("an ordinary streamed answer is untouched, and the stream still closes", async () => {
  const text = "المشروع واقف عند خطوة الاختبار، والخطوة اللي بعدها النشر.";
  const body = await bodyOf(text);
  assert(body.includes(text), `the answer was rewritten: ${body}`);
  assert(body.includes('"done":true'), `the stream has no done event: ${body}`);
  assert(body.includes('"request_id":"r-1"'), `the stream lost the turn's own fields: ${body}`);
});
