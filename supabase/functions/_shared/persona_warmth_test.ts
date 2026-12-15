// What reaches the model when he talks to her, held against his own words.
//
// These are not style opinions: each assertion is one of the things he asked for on 15 December at
// 10:55 - a full answer when it matters, no line cap, no rule pile, a feeling answered before a
// solution - or one of the five real messages that show where she used to go wrong.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { EGYPTIAN_PERSONA_LAYER } from "./egyptian_persona.ts";
import { buildSulyIdentityContext } from "./identity_context.ts";
import { stripUnsolicitedIdentity } from "./identity_guard.ts";
import { stripUnsupportedAttribution } from "./attribution_guard.ts";

const PROMPT = `${buildSulyIdentityContext(false, { isOwner: true, name: "Admin" }).systemPrompt}\n\n${EGYPTIAN_PERSONA_LAYER}`;

Deno.test("the prompt says the answer is as long as the thing asked, and never caps it", () => {
  // The line count rule left with the rewrite: "as long as the thing asked" is the rule, and a second
  // sentence saying there is no fixed number was the same rule twice.
  assert(PROMPT.includes("على قد الحاجة اللي اتسألت"), "the length law is in the prompt");
});

Deno.test("the caps that made her clipped are gone from conversation", () => {
  for (const cap of [
    "رد دافي في سطر قصير",
    "وقول في سطر واحد إيه اللي وقفك",
    "في سطرين، وما تزوّدش سنة تأسيس",
  ]) {
    assertEquals(PROMPT.includes(cap), false, `the cap is still in the prompt: ${cap}`);
  }
});

Deno.test("a feeling is answered before a solution", () => {
  assert(PROMPT.includes("الإحساس قبل أي حل"), "the order is stated");
});

Deno.test("padding is named as the failure, not as a missing rule", () => {
  assert(PROMPT.includes("مفيش حشو"), "padding is forbidden in so many words");
  // The "a sentence that summarises what you just said" clause went with the rewrite; "no padding"
  // is the rule it was an example of.
});

// His own five messages, the shapes she gets wrong. Each one: the prompt that reaches the model
// carries the rule for that shape, and the exit guards do not remove a warm answer.
const FIXTURES: Array<{ when: string; his: string; rule: string }> = [
  { when: "15 Dec 11:14", his: "لو مش هتعرفي تمسكي المشروع قولي اشوف حد غيرك لانك بوختي اوووي", rule: "الإحساس قبل أي حل" },
  { when: "14 Dec 11:25", his: "لما تقول لها تصبحي على خير المفروض يكون في حب وحنان", rule: "الإحساس قبل أي حل" },
  { when: "14 Dec 11:10", his: "انا بدخل على جيت هاب عادي ما فيش اي مشكله ومش ظاهر لي تحقق ليه بقى", rule: "لو فيه سؤال، أول سطر هو الإجابة نفسها" },
  { when: "14 Dec 3:33", his: "عايز بقا تبعت الرساله كلها عادي او تختصرها لو المستخدم طلب", rule: "أول حرف في ردك هو أول حرف في الحاجة نفسها" },
  { when: "14 Dec 11:19", his: "بتقوليلي عندها 100 مهارة فين المهارات دي ما هي مبترحفش تستخدمهم", rule: "مكتوب في ذاكرة الحساب" },
];

Deno.test("each of his five messages has its rule in the prompt", () => {
  for (const fixture of FIXTURES) {
    assert(PROMPT.includes(fixture.rule), `${fixture.when}: the prompt lost «${fixture.rule}»`);
  }
});

Deno.test("the guards leave a warm answer alone on his own messages", () => {
  const warm = "أنا سولينا، ومش هسيبك. المشروع واقف عند خطوة الاختبار، وده اللي هنعمله دلوقتي.";
  for (const fixture of FIXTURES) {
    assertEquals(stripUnsolicitedIdentity(warm, fixture.his), warm, `${fixture.when}: the identity guard cut the warmth`);
    assertEquals(stripUnsupportedAttribution(warm, ""), warm, `${fixture.when}: the attribution guard cut an answer that claims nothing`);
  }
});
