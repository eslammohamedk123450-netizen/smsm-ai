import { escapeHtml, isEntityParseError, toTelegramHtml } from "./markdown.ts";
import {
  assertEquals,
  assertIncludes,
  assertNotIncludes,
} from "./test_support.ts";

Deno.test("bold, inline code and headings become Telegram tags", () => {
  const html = toTelegramHtml("**مهم** وفيه `npm test`\n## عنوان");
  assertIncludes(html, "<b>مهم</b>");
  assertIncludes(html, "<code>npm test</code>");
  assertIncludes(html, "<b>عنوان</b>");
});

Deno.test("fenced code keeps its language and its characters", () => {
  const html = toTelegramHtml("```ts\nconst a = 1 < 2 && 3 > 2;\n```");
  assertIncludes(html, '<pre><code class="language-ts">');
  assertIncludes(html, "1 &lt; 2 &amp;&amp; 3 &gt; 2");
  assertIncludes(html, "</code></pre>");
});

Deno.test("plain text is escaped so Telegram can parse it", () => {
  assertEquals(escapeHtml("a < b & c > d"), "a &lt; b &amp; c &gt; d");
  assertEquals(toTelegramHtml("5 < 6"), "5 &lt; 6");
});

Deno.test("links survive, and a javascript: link does not", () => {
  assertIncludes(
    toTelegramHtml("[الموقع](https://suly.cloud)"),
    '<a href="https://suly.cloud">الموقع</a>',
  );
  assertNotIncludes(
    toTelegramHtml("[خطر](javascript:alert(1))"),
    'href="javascript',
  );
});

Deno.test("snake_case prose is left alone (no italic conversion)", () => {
  const text = "استخدم suly_messages و telegram_links في الاستعلام.";
  assertEquals(toTelegramHtml(text), text);
});

Deno.test("entity parse errors are recognised from Telegram's description", () => {
  assertEquals(
    isEntityParseError("Bad Request: can't parse entities: unexpected end tag"),
    true,
  );
  assertEquals(isEntityParseError("Bad Request: message is too long"), false);
});
