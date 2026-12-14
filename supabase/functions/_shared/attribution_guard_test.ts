// The attribution guard, as tests rather than a script.
//
// This file used to be four bare assertions at the top level: they ran when the file was imported,
// which meant they had no name, no count, and nothing that could fail a test run - the runner reported
// "registered no tests" and moved on. Same claims, now each one a named test, so a failure says which
// claim broke.
import { assert, assertEquals } from "jsr:@std/assert";
import { stripUnsupportedAttribution } from "./attribution_guard.ts";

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
