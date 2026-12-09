import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildDeliveryDirective, detectFileKind, extractFirstUrl } from "./file_and_link_intent.ts";

Deno.test("an Arabic request for a Word file names document.word", () => {
  const text = "اعمل لي ملف Word عن فوائد المشي اليومي، واستخدم مهارة مستند Word";
  assertEquals(detectFileKind(text), "word");
  const directive = buildDeliveryDirective(text);
  assertEquals(directive.includes("document.word"), true);
  assertEquals(directive.includes("never say you cannot create files"), true);
});

Deno.test("talking about a file without asking for one adds nothing", () => {
  assertEquals(detectFileKind("الملف ده وورد ولا بي دي اف؟"), null);
  assertEquals(buildDeliveryDirective("الملف ده وورد ولا بي دي اف؟"), "");
});

Deno.test("a link in the message turns into a link_summary instruction", () => {
  const text = "لخص لي أهم حاجة في الصفحة دي: https://openai.com/news/";
  assertEquals(extractFirstUrl(text), "https://openai.com/news/");
  const directive = buildDeliveryDirective(text);
  assertEquals(directive.includes("reading.link_summary"), true);
  assertEquals(directive.includes("Never reply that you cannot open"), true);
});

Deno.test("excel and powerpoint are recognised", () => {
  assertEquals(detectFileKind("اعمل لي شيت اكسل بالمصاريف"), "excel");
  assertEquals(detectFileKind("جهز لي عرض تقديمي بوربوينت عن المشروع"), "presentation");
});
