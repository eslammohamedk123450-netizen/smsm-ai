import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { pastedBodyFrom } from "./pasted_body.ts";

// The lesson text is the shape that broke on 14 Dec: a short instruction, then a document made of two
// headed paragraphs.
const LESSON_ONE =
  "الدرس ١ — النيل وأصله\n\nالنيل أطول أنهار العالم، وطوله حوالي ٦٦٥٠ كيلومتر من منابعه في هضبة البحيرات والحبشة حتى مصبه في البحر المتوسط. يمر النيل في السودان ومصر، ويجري في مصر من أسوان جنوباً حتى رشيد ودمياط شمالاً. قبل بناء السد العالي كانت الفيضانات السنوية تحمل الطمي وتخصّب الأرض الزراعية.";
const LESSON_TWO =
  "الدرس ٢ — الزراعة في الدلتا\n\nتعتمد الزراعة في الدلتا على الري المستمر من الترع، وأهم المحاصيل القطن والأرز والقمح والبرسيم. القطن المصري طويل التيلة ويُصدَّر للخارج. مياه الري تصل إلى الحقول عبر شبكة من الترع والمصارف.";
const ASK = "ضيف المادة دي عندي في قسم التعلم وابدأ اسألني منها";

Deno.test("the instruction first, the document after: the document is what fills the field", () => {
  const filled = pastedBodyFrom(`${ASK}\n\n${LESSON_ONE}\n\n${LESSON_TWO}`);
  if (filled === null) throw new Error("a message carrying two lessons must produce a body");
  if (filled.includes(ASK)) throw new Error("the instruction ended up in the field instead of the document");
  assertEquals(filled.includes("النيل أطول أنهار"), true, "the first lesson is in the body");
  assertEquals(filled.includes("تعتمد الزراعة في الدلتا"), true, "the second lesson is in the body, whole");
});

Deno.test("the instruction last: the document before it is the field, not the ask", () => {
  // The case that decides whether this is safe. If the rule were "the longest block wins" and the ask
  // were long, the ask would be handed to a skill as if it were the lesson.
  const filled = pastedBodyFrom(`${LESSON_ONE}\n\n${LESSON_TWO}\n\n${ASK}`);
  if (filled === null) throw new Error("a message carrying two lessons must produce a body");
  if (filled.includes(ASK)) throw new Error("the trailing instruction was taken as the content");
  if (!filled.startsWith("الدرس ١ — النيل وأصله")) throw new Error(`the body must start at the document, got: ${filled.slice(0, 40)}`);
});

Deno.test("an instruction at both ends is stripped from both, and the document between them stays", () => {
  const filled = pastedBodyFrom(`${ASK}\n\n${LESSON_ONE}\n\n${LESSON_TWO}\n\nعايز أسئلة من الدرس التاني بس`);
  if (filled === null) throw new Error("expected a body");
  if (filled.includes(ASK) || filled.includes("عايز أسئلة")) throw new Error("an instruction block survived into the content");
  assertEquals(filled.includes("تعتمد الزراعة في الدلتا"), true, "both lessons survive");
});

Deno.test("a document with no instruction around it is kept whole", () => {
  const filled = pastedBodyFrom(`${LESSON_ONE}\n\n${LESSON_TWO}`);
  assertEquals(filled, `${LESSON_ONE}\n\n${LESSON_TWO}`, "two long blocks are one document, not one block and an ask");
});

Deno.test("a sentence is not a document, so nothing is filled", () => {
  assertEquals(pastedBodyFrom("ضيف المادة دي"), null);
  assertEquals(pastedBodyFrom(""), null);
  assertEquals(pastedBodyFrom("إيه المواد اللي عندي؟"), null);
});

Deno.test("a long single paragraph with an instruction line on top keeps the paragraph", () => {
  const paragraph = LESSON_ONE.split("\n\n")[1];
  const filled = pastedBodyFrom(`${ASK}\n\n${paragraph}`);
  assertEquals(filled, paragraph, "the body is his own paragraph, unchanged");
});
