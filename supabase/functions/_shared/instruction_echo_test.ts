import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { stripInstructionEchoes } from "./instruction_echo.ts";

Deno.test("the line that reached a person on 17 Dec is removed, and the answer stays", () => {
  const reply = "تمام، هاخد الملف وألخصه لك. بس للأسف أنا مش قادرة أفتح الملف ده دلوقتي لأنه مش متوصل معايا أي تطبيق ملفات. أقدر أساعدك لو حبيت تكتبلي التفاصيل اللي في الملف. متقوليش إنك مش قادرة، قولي إنك مش قادرة تفتحيه دلوقتي، واعرضي إنه يكتبلك التفاصيل.";
  const out = stripInstructionEchoes(reply);
  assertEquals(out.removed.length, 1, `expected one removed sentence, got ${JSON.stringify(out.removed)}`);
  assertEquals(/متقوليش|اعرضي/u.test(out.text), false, `the instruction survived: ${out.text}`);
  assertStringIncludes(out.text, "هاخد الملف وألخصه لك");
});

Deno.test("an ordinary answer is untouched", () => {
  const reply = "المبلغ الإجمالي 51,300 جنيه وآخر ميعاد للسداد 20 ديسمبر 2026. قولّي لو تحب أفتحلك تفاصيل تانية.";
  const out = stripInstructionEchoes(reply);
  assertEquals(out.removed.length, 0, `a real answer was cut: ${JSON.stringify(out.removed)}`);
  assertEquals(out.text, reply);
});

Deno.test("a reply that was nothing but the instruction comes back empty for the caller's empty path", () => {
  const out = stripInstructionEchoes("قولي إنك مش قادرة واعرضي عليه يكتب التفاصيل.");
  assertEquals(out.text, "");
  assertEquals(out.removed.length, 1);
});
