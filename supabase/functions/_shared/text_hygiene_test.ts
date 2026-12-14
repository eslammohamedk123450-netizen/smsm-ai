import { stripMarkdownEmphasis } from "./text_hygiene.ts";

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

Deno.test("bold markers reach him as words, not stars", () => {
  assertEquals(stripMarkdownEmphasis("**جيميلك: رسالة واحدة**"), "جيميلك: رسالة واحدة");
});

Deno.test("a heading marker is dropped", () => {
  assertEquals(stripMarkdownEmphasis("## العنوان\nباقي الكلام"), "العنوان\nباقي الكلام");
});

Deno.test("a code block is left exactly as it is", () => {
  const block = "شوف ده:\n```\nconst x = 1;\n```\nوبس.";
  assertEquals(stripMarkdownEmphasis(block), block);
});

Deno.test("a good-morning sentence is untouched", () => {
  assertEquals(stripMarkdownEmphasis("صباح النور ☀️ إيه الأخبار؟"), "صباح النور ☀️ إيه الأخبار؟");
});
