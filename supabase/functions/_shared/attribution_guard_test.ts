// The attribution guard, as tests rather than a script.
//
// This file used to be four bare assertions at the top level: they ran when the file was imported,
// which meant they had no name, no count, and nothing that could fail a test run - the runner reported
// "registered no tests" and moved on. Same claims, now each one a named test, so a failure says which
// claim broke.
import { assert, assertEquals } from "jsr:@std/assert";
import { attributesToPerson, stripUnsupportedAttribution } from "./attribution_guard.ts";

// The sentence from tonight: he said he granted the permission, she said he told her she has it.
const his = "انا حدتلك صلاحيه مستودع اسمه سولي بلس شوفي كده";
const hers = "ظاهرلي إن Gmail وGitHub موصولين. وكنت قلتلي قبل كده إن عندي صلاحية على مستودع «سولي بلس».";

Deno.test("attribution: a claim he never made is stripped, the rest of the answer stays", () => {
  assertEquals(stripUnsupportedAttribution(hers, his), "ظاهرلي إن Gmail وGitHub موصولين.");
});

Deno.test("attribution: a claim he really made is kept", () => {
  const saidByHim = "عايزك تفتكري إننا اتفقنا نخلص التقرير النهاردة الصبح بدري";
  const repeatsIt = "زي ما اتفقنا نخلص التقرير النهاردة الصبح بدري، هبدأ دلوقتي.";
  assertEquals(stripUnsupportedAttribution(repeatsIt, saidByHim), repeatsIt);
});

Deno.test("attribution: an ordinary answer carries no attribution and is never touched", () => {
  const plain = "Gmail وGitHub موصولين، وCalendar مش موصول.";
  assertEquals(stripUnsupportedAttribution(plain, his), plain);
});

Deno.test("attribution: with no history at all, nothing may be attributed to him", () => {
  assertEquals(stripUnsupportedAttribution("إنت قلت إنك موافق على المسودة.", ""), "");
});

Deno.test("attribution: the guard never empties an answer that attributes nothing", () => {
  // The other direction of the same rule: stripping is not a licence to blank a reply.
  const answer = "لسه محتاجة منك اسم الريبو وأنا أكمّل.";
  assert(stripUnsupportedAttribution(answer, "").length > 0, "a clean answer must survive");
});

// 21 Dec: the person who caught an invention lost the sentence that acknowledged it.
//
// He wrote «إنت قلت لي «البحث اترفض في اللفة دي»، وده مش صح.» - he is correcting her. Her answer repeats
// that sentence to say what actually happened, and the guard removed it: it carried an attribution
// phrase and not four of his words in a row, so the reply came back empty and the exit then apologised
// for a turn where nothing had been attempted. The guard is meant to catch what we put in his mouth,
// not to delete what he said.
Deno.test("a person correcting her keeps the sentence he wrote and the answer that admits it", () => {
  const heWrote = "إنت قلت لي «البحث اترفض في اللفة دي»، وده مش صح.";
  // One sentence, which is how the real reply came: the acknowledgement and the correction joined by a
  // dash, so removing the sentence removed the correction with it.
  const sheAnswered =
    "إنت قلت لي إن البحث اترفض في اللفة دي، بس ده مش صح - اللي حصل فعلًا إن البحث مالاقاش مصدر أقدر أثق فيه، فمش هقولك رقم من دماغي.";
  const kept = stripUnsupportedAttribution(sheAnswered, heWrote);
  assert(kept.includes("مالاقاش مصدر"), `the correction was removed: "${kept}"`);
  assert(kept.includes("بس ده مش صح"), `the sentence he wrote was removed: "${kept}"`);
  assertEquals(attributesToPerson(kept), true, "the acknowledgement should still name what he said");
});

Deno.test("an invention wearing his sentence's shape is still removed", () => {
  // Same attribution phrase, nothing of his substance: this is the defect the guard exists for.
  const heWrote = "إنت قلت لي «البحث اترفض في اللفة دي»، وده مش صح.";
  const invented = "إنت قلت لي إنك عايز تحجز تذكرة القطر بكرة الصبح.";
  assertEquals(stripUnsupportedAttribution(invented, heWrote).trim(), "");
});
