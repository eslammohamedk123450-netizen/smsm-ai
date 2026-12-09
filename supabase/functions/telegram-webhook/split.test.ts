import { splitMessage, splitPlainText } from "./split.ts";
import { assert, assertEquals } from "./test_support.ts";

const LIMIT = 4096;

function fenceBalance(chunk: string): number {
  return (chunk.match(/```/g) ?? []).length;
}

Deno.test("short text is one message, untouched", () => {
  const text = "أهلاً، دي رسالة قصيرة.";
  assertEquals(splitMessage(text), [text]);
});

Deno.test("text exactly at the limit is not split", () => {
  const text = "ا".repeat(LIMIT);
  assertEquals(splitMessage(text).length, 1);
});

Deno.test("one character over the limit is split", () => {
  const chunks = splitMessage("ا".repeat(LIMIT + 1));
  assertEquals(chunks.length, 2);
  assertEquals(chunks.join(""), "ا".repeat(LIMIT + 1));
});

Deno.test("every chunk stays inside the platform limit", () => {
  const paragraph = "ده نص طويل بيتكلم عن الوكيل والمحادثة والذاكرة. ".repeat(
    400,
  );
  const chunks = splitMessage(paragraph);
  assert(chunks.length > 1, "expected a split");
  for (const chunk of chunks) {
    assert(chunk.length <= LIMIT, `chunk of ${chunk.length} exceeds the limit`);
  }
});

Deno.test("paragraph boundaries are preferred over mid-sentence cuts", () => {
  const first = "الفقرة الأولى. ".repeat(160).trim();
  const second = "الفقرة التانية. ".repeat(160).trim();
  const chunks = splitMessage(`${first}\n\n${second}`);
  assert(chunks.length >= 2, "expected several chunks");
  assert(
    chunks[0].trimEnd().endsWith("."),
    `first chunk ended mid-sentence: ${chunks[0].slice(-40)}`,
  );
});

Deno.test("words are never cut in half", () => {
  const words = Array.from({ length: 900 }, (_, index) => `كلمة${index}`);
  const chunks = splitMessage(words.join(" "));
  for (const chunk of chunks) {
    for (const word of chunk.split(/\s+/)) {
      assert(/^كلمة\d+$/.test(word), `split a word apart: ${word}`);
    }
  }
});

Deno.test("an unbreakable token is cut, and nothing is lost", () => {
  const url = `https://example.com/${"a".repeat(LIMIT * 2)}`;
  const chunks = splitMessage(url);
  assert(chunks.length >= 2, "expected a hard split");
  assertEquals(chunks.join(""), url);
  for (const chunk of chunks) {
    assert(chunk.length <= LIMIT, "chunk exceeds the limit");
  }
});

Deno.test("an emoji is never split across two messages", () => {
  const text = `${"ا".repeat(LIMIT - 1)}😀${"ا".repeat(10)}`;
  const chunks = splitMessage(text);
  for (const chunk of chunks) {
    const last = chunk.charCodeAt(chunk.length - 1);
    assert(
      !(last >= 0xd800 && last <= 0xdbff),
      "chunk ends on a lone high surrogate",
    );
  }
  assertEquals(chunks.join(""), text);
});

Deno.test("a long code block is closed and reopened, never left hanging", () => {
  const body = Array.from(
    { length: 600 },
    (_, index) => `const value${index} = ${index};`,
  ).join("\n");
  const chunks = splitMessage(
    "شوف الكود ده:\n```ts\n" + body + "\n```\nوبعدين قولي رأيك.",
  );
  assert(chunks.length > 1, "expected a split");
  for (const chunk of chunks) {
    if (chunk.includes("```")) {
      assertEquals(
        fenceBalance(chunk) % 2,
        0,
        `unbalanced fences in: ${chunk.slice(0, 40)}`,
      );
    }
  }
  const codeChunks = chunks.filter((chunk) => chunk.includes("```ts"));
  assert(
    codeChunks.length >= 1,
    "expected the reopened fence to keep its language",
  );
});

Deno.test("empty input produces no messages", () => {
  assertEquals(splitMessage(""), []);
  assertEquals(splitMessage("   \n\n "), []);
});

Deno.test("plain splitting keeps sentence terminators", () => {
  const text = "جملة أولى. جملة تانية؟ جملة تالتة!";
  assertEquals(splitPlainText(text, 200), [text]);
});
