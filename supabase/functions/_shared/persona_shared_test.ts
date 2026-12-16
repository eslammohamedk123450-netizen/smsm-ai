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
import { ADDRESS_RULE, INTERNALS_RULE, RECORD_RECITE_RULE, STATE_CLAIM_RULE } from "./state_claim_rule.ts";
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
  assert(/ما عندكيش|معندكيش/.test(STATE_CLAIM_RULE), `the rule does not name it: ${STATE_CLAIM_RULE}`);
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
