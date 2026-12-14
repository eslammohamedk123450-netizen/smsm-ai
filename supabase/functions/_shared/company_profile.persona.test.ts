// The canned answers bypass the model entirely, so the layer never touches them.
// If they drifted into فصحى, the same question would be answered in two voices
// depending on whether it hit the canned path. This test keeps them in the same
// register as the layer, and keeps the assistant's name in the answer a person
// reads when they ask who it is.
import { assistantAnswer, creatorAnswer, identityAnswer, speakerBlock } from "./company_profile.ts";
import { detectEgyptianDrift, egyptianRegisterHits, EGYPTIAN_PERSONA_LAYER } from "./egyptian_persona.ts";

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const CANNED: ReadonlyArray<[string, string]> = [
  ["identity", identityAnswer()],
  ["assistant", assistantAnswer()],
  ["creator", creatorAnswer()],
];

Deno.test("canned answers: each one stays in the layer's register", () => {
  for (const [name, answer] of CANNED) {
    const hits = egyptianRegisterHits(answer);
    assert(hits.formalStrong.length === 0, `${name} carries formal markers: ${hits.formalStrong.join(", ")}`);
    const report = detectEgyptianDrift(answer);
    assert(report.ok, `${name} reads as ${report.verdict}`);
  }
});

Deno.test("canned answers: the assistant says its name when asked who it is", () => {
  const answer = identityAnswer();
  assert(answer.includes("سولينا"), "the identity answer must carry the assistant's name");
  assert(EGYPTIAN_PERSONA_LAYER.includes("سولينا"), "the layer must carry the same name");
});

Deno.test("canned answers: the creator answer names the company and the founder", () => {
  const answer = creatorAnswer();
  assert(/suly[\s-]*technologies/i.test(answer), "the company must be named");
  // «إسلام محمد», the form he asked to be shown as (5 Dec), not the three-part record. This test used
  // to demand the full name while reply_grounding_test.ts demanded the opposite, so the two could
  // never both pass and one of them was always red. One rule, stated once, in both places.
  assert(answer.includes("إسلام محمد"), "the founder must be named");
  assert(!answer.includes("البدوي"), "the third name is a record, not an answer");
});

Deno.test("canned answers: none of them opens by introducing itself", () => {
  for (const [name, answer] of CANNED) {
    const openings = ["أهلاً بك", "يسعدني", "إليك", "يمكنك"];
    for (const opening of openings) {
      assert(!answer.trimStart().startsWith(opening), `${name} opens with «${opening}»`);
    }
  }
});

Deno.test("speakerBlock: the account name is information, never a form of address", () => {
  // 13 Dec 18:12: «يا حبي وحشتيني» came back «وإنت كمان يا Admin، منوّر الكلام 😊 إيه أخبارك؟».
  const block = speakerBlock(undefined, { isOwner: true });
  assert(block.length > 0, "the owner is told who they are");
  // The newest speaker block says the same thing in its own words: the full name is information he
  // holds, not a line he reads out, and opening a reply with the first name is forbidden.
  assert(block.includes("مش حاجة تقراها عليه"), "the block must say the name is not a form of address");
  assert(block.includes("ممنوع «يا "), "the block must forbid opening with the name");
  for (const word of ["أدمن", "Admin", "مستخدم", "عميل", "صاحب الحساب"]) {
    assert(block.includes(word), `the block must name the staff word it forbids (missing ${word})`);
  }
});
