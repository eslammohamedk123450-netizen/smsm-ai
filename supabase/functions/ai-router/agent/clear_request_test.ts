// Two sentences the model was given, both of which told it to ask instead of act.
//
// The picture request «اعمل صورة قطة بتشرب قهوة» failed on eight models and every one of them answered
// with a question. Two rewordings, no code: the tool's required field demanded details the person
// never gave, and the self-memory boundary line - his rule about not inventing facts - read as
// permission to ask about anything unstated. A clear request must not produce a clarify.
import { assert } from "jsr:@std/assert";
import { MEDIA_SKILLS } from "../skills/families/media.ts";

// The 13 Dec seed is applied, so its row will never run again: the bounded rule lives in its own
// migration, and a test that read the applied file would be proving a fix that never reached a
// database. The seed is still read, to pin what actually ran.
const seed = await Deno.readTextFile(new URL("../../../migrations/20261213221000_memory_seed.sql", import.meta.url));
const ruleMigration = await Deno.readTextFile(new URL("../../../migrations/20261215070000_clear_request_rule_is_a_migration.sql", import.meta.url));

const imageTool = MEDIA_SKILLS.find((skill) => skill.id === "media.image_generate");
if (!imageTool) throw new Error("media.image_generate is gone");

Deno.test("the image tool's one required field asks for the subject, not for details the person did not give", () => {
  const props = imageTool.props as Record<string, { description?: string }>;
  const promptField = String(props.prompt?.description ?? "");
  assert(promptField.length > 0, "the prompt field has no description");
  // The old text demanded «بكل تفاصيلها» with style, colour and size, which is a tool telling the
  // planner it is under-specified. The subject is the requirement; the rest is optional and defaulted.
  assert(!promptField.includes("بكل تفاصيلها"), "the field demands every detail again");
  assert(promptField.includes("متسألوش"), "the field no longer says not to ask for what was not given");
  assert(promptField.includes("قطة بتشرب قهوة"), "the field no longer shows a complete example");
  assert(imageTool.required?.includes("prompt"), "prompt stopped being the only required field");
});

Deno.test("the no-invention rule governs claims, and says so", () => {
  const applied = seed.split("\n").find((row) => row.includes("مفيش بينات وهمية"));
  assert(applied, "the applied seed lost its no-invention line");
  assert(!applied!.includes("مش عن الطلبات"), "the applied seed was edited; an applied migration does not run again");
  const line = ruleMigration.split("\n").find((row) => row.includes("مفيش بينات وهمية") && row.includes("مش عن الطلبات"));
  assert(line, "the no-invention boundary line is gone from the seed");
  // His rule stays: no fact without a source.
  assert(line!.includes("مش متسجلة"), "the rule no longer names unsourced facts");
  assert(line!.includes("مش متأكدة"), "the rule no longer tells her to say she is unsure");
  // And it is bounded: it is about what she states as fact, not about requests to act.
  assert(line!.includes("مش عن الطلبات"), "the rule is not bounded to claims, so a clear request can be answered with a question");
  assert(line!.includes("نفّذيه"), "the rule does not tell her to carry out a clear request");
});
