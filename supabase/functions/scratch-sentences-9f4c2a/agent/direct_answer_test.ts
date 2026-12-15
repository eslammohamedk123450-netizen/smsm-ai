import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { directAnswerMessages, directAnswerPrompt } from "./direct_answer.ts";

const REQUEST = "ايه آخر حاجة حصلت في أخبار التقنية النهاردة؟";
const EVIDENCE = '{"data":{"results":[{"title":"عنوان","url":"https://example.com","content":"نص"}]}}';

Deno.test("the fallback answers in Egyptian and claims no tools", () => {
  const prompt = directAnswerPrompt({ request: REQUEST });
  assertEquals(prompt.includes("Egyptian Arabic"), true);
  assertEquals(prompt.includes("no tools"), true);
  assertEquals(prompt.toLowerCase().includes("do not claim you searched"), true);
  // The prompt must keep the machinery off the screen: the model is told not to mention it.
  for (const word of ["planning", "quota", "provider", "attempts"]) {
    assertEquals(prompt.includes(word), true, `the prompt does not forbid "${word}"`);
  }
});

Deno.test("a question that needed a live source is told to say it could not check", () => {
  const live = directAnswerPrompt({ request: REQUEST });
  assertEquals(live.includes("could not check live sources"), true);
  assertEquals(live.includes("no invented dates"), true);

  const plain = directAnswerPrompt({ request: "اشرح لي الفرق بين الاتنين", evidence: EVIDENCE });
  assertEquals(plain.includes("could not check live sources"), false, "a question with no live need is told to apologise for it");
});

Deno.test("the fallback carries his question verbatim and nothing else", () => {
  const messages = directAnswerMessages({ request: `  ${REQUEST}  ` });
  assertEquals(messages.length, 2);
  assertEquals(messages[0].role, "system");
  assertEquals(messages[1].role, "user");
  assertEquals(messages[1].content, REQUEST);
});
