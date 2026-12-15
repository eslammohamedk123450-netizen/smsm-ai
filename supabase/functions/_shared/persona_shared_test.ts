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
import { INTERNALS_RULE, STATE_CLAIM_RULE } from "./state_claim_rule.ts";
import { EGYPTIAN_PERSONA_MARKER } from "./egyptian_persona.ts";
import { MINIMAL_CHAT_PERSONA } from "../telegram-webhook/minimal_chat.ts";
import { buildSulyIdentityContext } from "./identity_context.ts";

Deno.test("the direct answer path carries the shared character, whole", () => {
  // Exactly the character and the two rule constants, and nothing else: a line added here is a line
  // the router does not have, which is how the two paths drifted apart in the first place.
  assertEquals(
    MINIMAL_CHAT_PERSONA,
    `${SOLINA_CHARACTER}\n\n${STATE_CLAIM_RULE}\n\n${INTERNALS_RULE}`,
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
Deno.test("the router's identity block carries both claim rules", () => {
  const { systemPrompt } = buildSulyIdentityContext(false, { isOwner: true, name: "Admin" });
  assert(systemPrompt.includes(STATE_CLAIM_RULE), "the router's identity block lost the state rule");
  assert(systemPrompt.includes(INTERNALS_RULE), "the router's identity block lost the machinery rule");
});

Deno.test("the direct answer path carries both claim rules", () => {
  assert(MINIMAL_CHAT_PERSONA.includes(STATE_CLAIM_RULE), "the direct path lost the state rule");
  assert(MINIMAL_CHAT_PERSONA.includes(INTERNALS_RULE), "the direct path lost the machinery rule");
});
