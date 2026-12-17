// supabase/functions/_shared/instruction_copy_test.ts
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { stripCopiedInstruction } from "./instruction_copy.ts";

// The prompt the summariser is given, with the rule in it that was measured in a reply on 17 Dec.
const PROMPT =
  "انت بتلخص كتابًا عربيًا جزءًا جزءًا، وبترد على صاحبه. اكتب ملخص الجزء ده: أهم اللي فيه، في حدود ٢٠٠ كلمة، من جمل قصيرة. متقولش رأيك في الكتاب، ومتطلبيش منه حاجة: الملف عندك، ومتقوليش إنك مش قادرة تفتحه.";

Deno.test("a line copied out of the prompt is not part of the answer", () => {
  // The shape the door served: the summary, then a line of the rule in her voice.
  const reply = "الكتاب بيتكلم عن تاريخ القطن في مصر، وأهم فكرة فيه إن السوق اتغير بعد ١٨٧٠.\nمتقوليش إنك مش قادرة تفتحه.";
  const result = stripCopiedInstruction(reply, [PROMPT]);
  assertEquals(result.copied.length, 1, "the copied line was not seen");
  assert(!result.text.includes("اعرضي"), `the instruction is still in the answer: ${result.text}`);
  assert(!result.text.includes("متقوليش"), `the instruction is still in the answer: ${result.text}`);
  // The book is still summarised: only the copied line went.
  assert(result.text.includes("تاريخ القطن"), `the answer was cut down to nothing: ${result.text}`);
});

Deno.test("a rule copied whole, with no answer around it, leaves nothing rather than a fragment", () => {
  const reply = "الملف عندك، ومتقوليش إنك مش قادرة تفتحه.";
  const result = stripCopiedInstruction(reply, [PROMPT]);
  assertEquals(result.copied.length, 1);
  assertEquals(result.text, "");
});

Deno.test("the measured composition is not caught here, and that is why the rule was rewritten", () => {
  // The sentence the door served on 17 Dec was a composition of two rules, not a copy of one:
  // PART_SYSTEM's «ومتقوليش إنك مش قادرة تفتحه» plus INTERNALS_RULE's «قولي إنك ما قدرتيش، واعرضي
  // أقرب حاجة تقدر تعملها». A verbatim guard does not see it, and widening this to similarity would
  // start cutting true sentences. The fix for that sentence is the rule itself, which no longer hands
  // the model words to repeat.
  const served = "متقوليش إنك مش قادرة، قولي إنك مش قادرة تفتحيه دلوقتي، واعرضي إنه يكتبلك التفاصيل.";
  assertEquals(stripCopiedInstruction(served, [PROMPT]).copied.length, 0, "the guard started chasing similarity");
});

Deno.test("a paraphrase is not a copy, and is left alone", () => {
  // The guard is verbatim only. Chasing similarity is how a guard starts editing true sentences.
  const said = "الملف مش فاتح معايا دلوقتي، فمش هقدر ألخصه. تحب تكتبلي أهم النقط اللي فيه؟";
  const result = stripCopiedInstruction(said, [PROMPT]);
  assertEquals(result.copied.length, 0, `a paraphrase was treated as a copy: ${result.copied.join(" | ")}`);
  assertEquals(result.text, said);
});

Deno.test("a short line that happens to appear in the prompt is not evidence", () => {
  // «الملف عندك» is in the prompt and in ordinary speech. Twelve characters is the floor.
  const said = "الملف عندك\nوالملخص جاهز.";
  const result = stripCopiedInstruction(said, [PROMPT]);
  assertEquals(result.copied.length, 0, `a short line was cut: ${result.copied.join(" | ")}`);
});

Deno.test("no prompt means no check, and an empty reply stays empty", () => {
  const said = "متقوليش إنك مش قادرة، قولي إنك مش قادرة تفتحيه دلوقتي.";
  assertEquals(stripCopiedInstruction(said, []).text, said);
  assertEquals(stripCopiedInstruction("", [PROMPT]).text, "");
  assertEquals(stripCopiedInstruction("   ", [PROMPT]).text, "   ");
});
