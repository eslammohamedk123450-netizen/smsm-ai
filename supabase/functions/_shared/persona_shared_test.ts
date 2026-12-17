// One character, two prompts.
//
// On 15 Dec night the direct answer path and the router path were given two different texts for
// the same person, and every suite was green: the warmth test asserts the router's prompt, and
// nothing asserted that the direct path had the same character. These tests assert the shared
// constant rather than a sentence in each prompt, so a line removed from one path fails here by
// name instead of passing in the other path's suite.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { SOLINA_CHARACTER, SOLINA_CHARACTER_LAWS } from "./persona.ts";
import { EGYPTIAN_PERSONA_LAYER } from "./egyptian_persona.ts";
import { ADDRESS_RULE, ENGLISH_RULE, INTERNALS_RULE, RECORD_RECITE_RULE, STATE_CLAIM_RULE } from "./state_claim_rule.ts";
import { EGYPTIAN_PERSONA_MARKER } from "./egyptian_persona.ts";
import { MINIMAL_CHAT_PERSONA } from "../telegram-webhook/minimal_chat.ts";
import { buildSulyIdentityContext } from "./identity_context.ts";
import { buildPrunedSystemPrompt } from "./pruned_prompt.ts";

Deno.test("the direct answer path carries the shared character, whole", () => {
  // Exactly the character and the two rule constants, and nothing else: a line added here is a line
  // the router does not have, which is how the two paths drifted apart in the first place.
  assertEquals(
    MINIMAL_CHAT_PERSONA,
    `${SOLINA_CHARACTER}\n\n${STATE_CLAIM_RULE}\n\n${INTERNALS_RULE}\n\n${RECORD_RECITE_RULE}\n\n${ADDRESS_RULE}`,
    "the direct path's prompt is not the shared character plus the state rule and the machinery rule",
  );
});

Deno.test("the router path carries the shared character, whole", () => {
  // The marker first, because `hasEgyptianPersona` looks for it, then the character and nothing else.
  assertEquals(
    EGYPTIAN_PERSONA_LAYER,
    `${EGYPTIAN_PERSONA_MARKER}\n${SOLINA_CHARACTER}`,
    "the router's prompt is not the persona marker plus the shared character",
  );
});

Deno.test("the character still holds every law he asked for, on both paths", () => {
  for (const [law, line] of SOLINA_CHARACTER_LAWS) {
    assert(SOLINA_CHARACTER.includes(line), `the shared character lost: ${law}`);
    assert(MINIMAL_CHAT_PERSONA.includes(line), `the direct path lost: ${law}`);
    assert(EGYPTIAN_PERSONA_LAYER.includes(line), `the router path lost: ${law}`);
  }
});

// The two rules about what she may claim, on the path they were written for.
//
// Commit 71f7751a is titled "the state rule is one constant, two includes" and its own docstring says
// "the direct path and the router's identity block both include this string". Only the direct path
// did. Every failure behind that rule - a calendar said to be unconnected while the family was
// offered, two searches never run - happened on this block's path, so the include that was missing
// was the one that mattered. These assert the constants, so neither path can lose one quietly.
Deno.test("the router's identity block carries every shared rule, for a stranger too", () => {
  // Not only the owner's block: the account that recited the founder's record on 16 Dec had never met
  // him, so the rule has to be in the block a stranger reads.
  for (const speaker of [{ isOwner: true, name: "Admin" }, { isOwner: false, name: "Mona" }]) {
    const { systemPrompt } = buildSulyIdentityContext(false, speaker);
    assert(systemPrompt.includes(STATE_CLAIM_RULE), "the router's identity block lost the state rule");
    assert(systemPrompt.includes(INTERNALS_RULE), "the router's identity block lost the machinery rule");
    assert(systemPrompt.includes(RECORD_RECITE_RULE), "the router's identity block lost the record rule");
    assert(systemPrompt.includes(ADDRESS_RULE), "the router's identity block lost the address rule");
  }
});

Deno.test("the direct answer path carries every shared rule", () => {
  assert(MINIMAL_CHAT_PERSONA.includes(STATE_CLAIM_RULE), "the direct path lost the state rule");
  assert(MINIMAL_CHAT_PERSONA.includes(INTERNALS_RULE), "the direct path lost the machinery rule");
  assert(MINIMAL_CHAT_PERSONA.includes(RECORD_RECITE_RULE), "the direct path lost the record rule");
  assert(MINIMAL_CHAT_PERSONA.includes(ADDRESS_RULE), "the direct path lost the address rule");
});

Deno.test("the state rule names the first-person shape of the same false claim", () => {
  // 16 Dec: «ابعتيلي صوت» got «أنا ما عنديش صوت حقيقي أبعته ليك، أنا مساعدتك النصية هنا» - a claim
  // about what she has, while the voice family sits in her own skill index. The list of shapes in the
  // rule named «مش موجودة» and not this one, so this one went through.
  assert(/«ما عنديش»/.test(STATE_CLAIM_RULE), `the rule does not name it: ${STATE_CLAIM_RULE}`);
  // And the record rule says all three of the things that sentence on 16 Dec got wrong.
  assert(RECORD_RECITE_RULE.includes("التلاتي"), "the record rule does not name the triple name");
  assert(RECORD_RECITE_RULE.includes("بالعربي"), "the record rule does not ask for the Arabic name");
  assert(RECORD_RECITE_RULE.includes("سنة التأسيس"), "the record rule does not name the unasked year");
});

Deno.test("the address rule reaches every prompt shape, including the pruned one", () => {
  // 16 Dec: «معلش، لو كنتي عملتِ حاجة زعلتك أو مضايقاك، أنا آسفة» - a man addressed in the feminine,
  // and the mixed clause in the middle. The address lived in a router-only block, added only when the
  // account had a name, so the pruned mode and the plain-chat path had no address rule at all.
  assert(buildPrunedSystemPrompt().includes(ADDRESS_RULE), "the pruned prompt lost the address rule");
  assert(ADDRESS_RULE.includes("بالمذكر"), "the address rule does not say how to address him");
  assert(ADDRESS_RULE.includes("الاعتذار"), "the address rule does not cover the sentence that failed");
  assert(ADDRESS_RULE.includes("خلط"), "the address rule does not forbid mixing the two in one reply");
});

Deno.test("the state rule closes the claim in both directions: not the ability, and not the medium", () => {
  // 16 Dec, one conversation, two answers that contradict each other: «أنا مش بقدر أبعثلك صوت في
  // المحادثة دي» (right) and «بصوتي، أنا سامعاك تمام» (she claimed the reply was her voice). The
  // first shape is the one the list of «مش موجودة» now covers; the second is a claim about what this
  // reply is, and it has its own sentence.
  // Quoted in the first person, not in the second: the rule used to say «ولا إنك ما عندكيش», and on
  // 16 Dec that form came back to a man as «ما عندكيش اسم» - the rule's own feminine address copied
  // onto the person. The shape is her own words now, so it cannot be handed to him.
  assert(STATE_CLAIM_RULE.includes("«ما عنديش»"), "the rule lost the shape about what she has");
  assert(!STATE_CLAIM_RULE.includes("عندكيش"), `the rule addresses the person in the feminine: ${STATE_CLAIM_RULE}`);
  assert(STATE_CLAIM_RULE.includes("الرد المكتوب ده صوت"), "the rule lost the claim that this reply is her voice");
  // And it says nothing about the medium in general: telegram-webhook/voice_out.ts really does send a
  // voice reply, so a rule saying the reply is always text would be false in that role. The reviewer's
  // correction, 16 Dec, and this is the assertion that keeps it out.
  assert(!STATE_CLAIM_RULE.includes("اللي بيوصله مكتوب"), "the rule claims the medium is always text");
});

Deno.test("one English rule on every path: a name without an Arabic word, never a verb", () => {
  // The persona allowed «المصطلح اللي مالهاش مقابل مصري يفضل إنجليزي» and the pruned prompt forbade
  // every Latin letter in Arabic text. Same message, two paths, two rules - and «prioritize» came out
  // of the path that allowed it, for a verb that has an Egyptian word.
  // The same words on both paths, not merely the same meaning: one constant, interpolated twice.
  assert(SOLINA_CHARACTER.includes(ENGLISH_RULE), `the persona lost the rule: ${SOLINA_CHARACTER.slice(0, 120)}`);
  assert(buildPrunedSystemPrompt().includes(ENGLISH_RULE), "the pruned prompt does not carry the same sentence");
  assert(ENGLISH_RULE.includes("مش لفعل"), "the rule does not separate a name from a verb");
  assert(!buildPrunedSystemPrompt().includes("وممنوع الحروف الإنجليزي في نص عربي."), "the pruned prompt kept the absolute ban");
});

Deno.test("she is his friend, not a help desk: no formal address", () => {
  // Live turn, 16 Dec: «أنا تمام يا فندم». That is not manners, it is the wrong character - he asked
  // for a friend, not an assistant. The forms are named where the address is decided, on both paths,
  // and one few-shot example that taught «وتحت أمرك» lost it.
  // The character carries the three that matter on every door; the pruned prompt carries all four,
  // and the router reads both. The character has a size floor, so it names the shortest list.
  for (const form of ["يا فندم", "سيدي"]) {
    assert(SOLINA_CHARACTER.includes(`«${form}»`), `the persona does not forbid «${form}»: ${SOLINA_CHARACTER}`);
  }
  for (const form of ["يا فندم", "حضراتك", "سيدي", "تحت أمرك"]) {
    assert(buildPrunedSystemPrompt().includes(`«${form}»`), `the pruned prompt does not forbid «${form}»`);
  }
  assert(SOLINA_CHARACTER.includes("خاطبيه بالمذكر"), "the address rule left the character with them");
  assert(buildPrunedSystemPrompt().includes("يا فندم"), "the pruned prompt still allows it");
});

Deno.test("no few-shot example teaches her to say «تحت أمرك»", async () => {
  // The prohibition is not enough while an example in the prompt shows the opposite: writing-03 ended
  // «وتحت أمرك في أي وقت», and the model reads examples as instructions. Checked at the source,
  // because which examples a turn selects depends on the question.
  const source = await Deno.readTextFile(new URL("./egyptian_examples.ts", import.meta.url));
  // «سيدي» on its own is not checked: «سيدي جابر» is a district, and the vocative form is what the
  // persona forbids.
  for (const form of ["تحت أمرك", "يا فندم", "حضراتك"]) {
    assert(!source.includes(form), `a few-shot example still teaches «${form}»`);
  }
});

Deno.test("the pruned prompt's prohibition line is read by a test", () => {
  // The review planted «منوّر» and «إيه اللي أقدر أساعدك بيه» in an example and nothing failed: the
  // prohibition existed in the pruned prompt and no test read the line. These two are the ones a
  // planted reply got past.
  const pruned = buildPrunedSystemPrompt();
  for (const form of ["«منوّر»", "«إيه اللي أقدر أساعدك بيه»"]) {
    assert(pruned.includes(form), `the pruned prompt does not forbid ${form}`);
  }
});

Deno.test("the address rule and the state rule carry the words that make them rules", () => {
  // Both are compared to themselves everywhere else, so an emptied or rewritten constant passed every
  // test that only asked whether the prompt contains it. Review, 16 Dec.
  assert(ADDRESS_RULE.trim().length > 0, "the address rule is empty");
  assert(ADDRESS_RULE.includes("بالمذكر"), `the address rule lost the masculine default: ${ADDRESS_RULE}`);
  assert(ADDRESS_RULE.includes("ممنوع خلط"), `the address rule lost the ban on mixing: ${ADDRESS_RULE}`);
  assert(ADDRESS_RULE.includes("إلا لو قال إنه ست"), `the address rule lost the override: ${ADDRESS_RULE}`);
  assert(STATE_CLAIM_RULE.trim().length > 0, "the state rule is empty");
  assert(STATE_CLAIM_RULE.includes("«ما عنديش»"), `the state rule lost the shape of a real absence: ${STATE_CLAIM_RULE}`);
  assert(STATE_CLAIM_RULE.includes("مش مربوطة"), `the state rule lost the denial it forbids: ${STATE_CLAIM_RULE}`);
  assert(STATE_CLAIM_RULE.includes("الوعد بحاجة كمان كلام عن حالة"), `the state rule lost the promise clause: ${STATE_CLAIM_RULE}`);
});

Deno.test("the voice of 17 Dec: the introduction stops at the name, and no absolute ability is claimed", () => {
  // v527 was measured live with the full sentence still in the reply, and the prompt still carried it:
  // «أنا هنا عشان أساعدك وأسهّل عليك كل حاجة، وأقدر أعمل أي حاجة مكانك.» A promise she cannot keep,
  // said in the first line a stranger reads.
  assert(!SOLINA_CHARACTER.includes("أقدر أعمل أي حاجة مكانك"), "the absolute claim is still in her mouth");
  assert(!SOLINA_CHARACTER.includes("أسهّل عليك كل حاجة"), "the absolute claim is still in her mouth");
  assert(SOLINA_CHARACTER.includes("«أنا سولينا، مساعدتك الشخصية وصاحبتك.»"), "the exact introduction left with it");
  // And the rule that keeps it out, as behaviour rather than a sentence to say.
  assert(SOLINA_CHARACTER.includes("ما تدّعيش قدرة مطلقة"), "the rule against an absolute claim is gone");
  // The trim of the same day, which this tree never received: three laws, and the tool named with them.
  assert(!SOLINA_CHARACTER.includes("مش بتقولي إنك خلصت حاجة قبل ما تخلص"), "the old wording of the claim law is back");
  assert(SOLINA_CHARACTER.includes("واللي فاكره عنه هو وحسابه بيكون مكتوب في ذاكرة الحساب أو في أداة"), "the tool left the account law");
});

Deno.test("the four laws: the first one is back, and the list does not open with a conjunction", () => {
  // The law that stops her claiming a finished thing was cut on 17 Dec on the argument that
  // STATE_CLAIM_RULE covered it. The review read that rule: it is about state (connected, available,
  // present), the promise, and the medium of the reply - nothing about finishing. The only rule left
  // saying it was an instruction inside direct_loop.ts, one path. So it is back, in behaviour wording.
  assert(
    SOLINA_CHARACTER.includes("اللي بيقول إنه خلص حاجة، لازم تكون خلصت فعلاً في الدور ده"),
    "the claim law is gone again",
  );
  // And the list reads as a list: with the first item missing, it began «واللي مش بيرجع» and read as if
  // something had been cut from in front of it.
  const after = SOLINA_CHARACTER.split("مهما كان الكلام:")[1] ?? "";
  assert(after.trimStart().startsWith("اللي"), `the laws open with a conjunction: ${after.slice(0, 40)}`);
  assert(SOLINA_CHARACTER.includes("أربع حاجات بتعمليها"), "the count no longer matches the list");
});
