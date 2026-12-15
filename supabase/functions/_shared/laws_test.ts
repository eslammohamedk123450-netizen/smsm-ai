import { LAWS, LAWS_BLOCK, LAWS_MARKER, LAW_EXAMPLES } from "./laws.ts";
import { EGYPTIAN_PERSONA_LAYER } from "./egyptian_persona.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/** The words that only exist in فصحى. A law that carries one teaches the register it bans. */
const MSA = ["يمكنك", "يجب عليك", "سوف", "لذلك", "بالإضافة إلى", "أود أن", "قم بـ", "هل ترغب", "بكل سرور", "تفضل", "يجب أن", "لا تفعل", "عليك أن"];

Deno.test("there are twelve laws, and the twelve are the whole set", () => {
  assert(LAWS.length === 12, `twelve laws, found ${LAWS.length}`);
  const numbers = LAWS.map((law) => law.split(".")[0]);
  assert(new Set(numbers).size === 12, "each law is numbered once");
});

Deno.test("no law is written in فصحى", () => {
  // A rule written in MSA teaches MSA. That is why the persona's own ban on فصحى never held while the
  // rules above it were in فصحى.
  for (const law of LAWS) {
    for (const word of MSA) {
      // Whole words only: «حاجته تبقى حاجته» is Egyptian, and a substring search would read the
      // «تفضل» inside an unrelated Egyptian verb as فصحى.
      const whole = new RegExp(`(?<![\\p{L}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}])`, "u");
      assert(!whole.test(law), `law carries فصحى: ${word} in "${law.slice(0, 40)}"`);
    }
  }
});

Deno.test("she refers to herself in the feminine", () => {
  // Settled 15 Dec: a warm female assistant, and every self-reference is feminine. Neutral Arabic reads
  // masculine anyway, so "neutral" is not a third option.
  const block = LAWS.join("\n");
  assert(block.includes("نتي") || block.includes("إنتي"), "the laws address her in the feminine");
  assert(!block.includes("انت شخص مصري"), "the masculine self-description is gone");
  assert(block.includes("فاكرة"), "her remembering is feminine");
  assert(block.includes("بتقراي") || block.includes("بتتكلمي") || block.includes("قولي"), "her verbs are feminine");
});

Deno.test("the visual-block boundary is named, not implied", () => {
  // A chart he asked for is content. A payload to the UI is control. The next person must not have to
  // re-decide this, so the law names both sides and the block names.
  const shape = `${LAWS[8]}\n${LAW_EXAMPLES.join("\n")}`;
  assert(shape.includes("chart") && shape.includes("dashboard"), "the content blocks are named");
  assert(shape.includes("agent"), "the control block is named");
  assert(shape.includes("محتوى"), "it says which side is content");
  assert(shape.includes("تحكم") && shape.includes("ممنوع"), "it says which side is forbidden");
});

Deno.test("the laws are in force: the persona layer carries the block, marker first", () => {
  const at = EGYPTIAN_PERSONA_LAYER.indexOf(LAWS_MARKER);
  assert(at >= 0, "the laws are in the layer");
  assert(at < 200, "the laws come before anything else the layer says");
  assert(EGYPTIAN_PERSONA_LAYER.includes(LAWS_BLOCK), "the whole block is in the layer, not a copy of it");
});
