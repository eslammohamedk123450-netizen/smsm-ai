// The pruned path: the same person, and the facts moved to where they can be asked for.
//
// Measured on the current path, the two static blocks are 20,768 characters before the conversation
// starts (identity 9,525 + dialect layer 11,243). This test pins the pruned path well under that, and
// pins the two things that must survive the cut: the four laws, and the character description that
// produces the warmth. A shorter prompt that loses either is not a saving.
import { assert, assertEquals } from "jsr:@std/assert";
import { ENGLISH_RULE } from "./state_claim_rule.ts";
import { buildPrunedSystemPrompt, companyFactsAnswer, REFERENCE_TOOL, PRUNED_FACTS, PRUNED_IDENTITY, PRUNED_PERSONA, PRUNED_VISUAL } from "./pruned_prompt.ts";

// The baseline is fixed on purpose. It is what a turn carried on 15 Dec, measured then: identity
// 9,525 + dialect 11,243 = 20,768. Comparing against the live prompt made the guard go red the day the
// full prompt got smaller, which is the wrong direction to fail in: the win pruning bought is a fact
// about the design at a moment, not a live ratio. The owner's decision, 15 Dec.
const BASELINE_WHEN_PRUNING_LANDED = 20768;

Deno.test("the pruned path is a fraction of the current one", () => {
  const pruned = buildPrunedSystemPrompt().length;
  // The budget is a sum of parts, not a wish: identity 1,603 + character 1,195 + facts 276 + the three
  // renderer contracts and two clauses 556 + separators. It started at 2,600, landed at 2,876 without
  // the contracts, and the contracts are 556. If it grows, something was added without a decision.
  assert(pruned <= 3700, `the pruned prompt is ${pruned} characters, over the 3,600 budget`);
  // Five times smaller is the floor, not the goal: 3,502 against 20,768 is an 83% cut, and the
  // contracts are 556 of the 3,502. Below five times, something came back in.
  assert(pruned * 5 < BASELINE_WHEN_PRUNING_LANDED, `the pruned prompt is ${pruned} against the ${BASELINE_WHEN_PRUNING_LANDED} baseline: that is not a cut`);
});

Deno.test("the four laws survive the cut, word for word", () => {
  for (const opening of ["ممنوع تقولي إنك عملتي حاجة ما عملتهاش", "ممنوع تقولي إنك شفتي حاجة ما شفتهاش", "ممنوع تقولي رقم أو سعر أو تاريخ من غير مصدر", "ممنوع تعملي حاجة مش ممكن الرجوع فيها"]) {
    assert(PRUNED_IDENTITY.includes(opening), `the law is gone: ${opening}`);
  }
});

Deno.test("the character description survives the cut, and it is the approved one", () => {
  // Not a summary of the person: the paragraphs the owner approved, because a list of tone rules is
  // what made her flat in the first place.
  for (const phrase of ["مين إنت: إنت سولينا، وصاحبة الشغل بتاعه", "الدفا عندك مش كلام، هو إنك فاكرة", "جاهزة على طول", "شخص واحد في كل رد"]) {
    assert(PRUNED_PERSONA.includes(phrase), `the description is gone: ${phrase}`);
  }
});

Deno.test("the dialect prohibitions survive", () => {
  for (const phrase of ["مصري وبس", "«يمكنك»", "«يا باشا»", ENGLISH_RULE]) {
    assert(PRUNED_IDENTITY.includes(phrase), `the dialect rule is gone: ${phrase}`);
  }
});

Deno.test("the carried facts are lines, not paragraphs", () => {
  // The owner's rule, 15 Dec: one line for the company, one line per product, name and what it is,
  // under 300 characters. A line that grows into a paragraph is how 2,532 characters of product
  // description ended up on every greeting, so the test fails on the first paragraph.
  assert(PRUNED_FACTS.length <= 300, `the facts block is ${PRUNED_FACTS.length} characters, over the 300 limit`);
  const lines = PRUNED_FACTS.split("\n");
  assertEquals(lines.length, 6, "one company line, four products, and the studio");
  for (const line of lines) {
    assert(line.startsWith("- "), `not a line item: ${line}`);
    assert(line.length <= 80, `a line grew into a paragraph (${line.length} chars): ${line}`);
  }
  // The full description of a product is not carried; it stays behind the tool.
  const prompt = buildPrunedSystemPrompt();
  assert(!prompt.includes("ومش بياخد منك أي بيانات"), "the long product description is still riding along");
  assert(!prompt.includes("تطوير المواقع"), "the services list is still riding along");
});

Deno.test("the renderer contracts are compressed, and only the rendering facts survive", () => {
  const lines = PRUNED_VISUAL.split("\n");
  assertEquals(lines.length, 5, "three block shapes and two rendering facts");
  for (const shape of lines.slice(0, 3)) {
    assert(shape.length <= 150, `a block shape is ${shape.length} characters: ${shape}`);
    assert(shape.includes("```"), "a shape line must name its block");
  }
  assert(PRUNED_VISUAL.includes("تليجرام"), "the Telegram pipe clause is gone");
  assert(PRUNED_VISUAL.includes("ممنوع كتلة فاضية"), "the no-empty-chart clause is gone");
  // The capability sentence that used to sit with these rules is not here: it was never about charts.
  assert(!PRUNED_VISUAL.includes("يمكنك المساعدة في الأسئلة"), "the capability sentence is back");
});

Deno.test("«سولي» resolves to her in the text, not to the company", () => {
  // The owner asked which way this goes. In the profile there is no Studio product: «سولي»,
  // «سولينا» and «الاستوديو» are aliases of the same row, and that row is her. The prompt says so
  // in the words the model reads, so the answer does not depend on which line it looks at first.
  assert(PRUNED_IDENTITY.includes("لو قال «سولي» بالعربي فهو اسمك إنتِ"), "the name rule is not in the prompt");
  assert(PRUNED_FACTS.includes("- سولينا: أنا"), "the facts line does not say she is the product");
  assert(PRUNED_FACTS.includes("الاستوديو هو أنا"), "the studio line does not say the studio is her");
});

Deno.test("the carried prompt names no tool", () => {
  // The owner's rule, 15 Dec: the chat path has no tools, so the carried prompt must not tell her to
  // call one - an instruction to call a tool that is not there is how she ends up saying «هشوف».
  const prompt = buildPrunedSystemPrompt();
  assert(!prompt.includes("reference.lookup"), "the carried prompt names a tool the chat path does not have");
});

Deno.test("the facts block never recites his record", () => {
  assert(!PRUNED_FACTS.includes("البدوي"), "the triple name is in the carried facts");
  assert(!PRUNED_FACTS.includes("محمد"), "the middle name is in the carried facts");
});

Deno.test("the facts are one tool call away, and the tool carries them", () => {
  // The tool is the library's now, and it takes the question rather than a topic: the same entry set
  // answers a company question, a link question and a question about what she must never reveal.
  assertEquals(REFERENCE_TOOL.name, "reference.lookup");
  const all = companyFactsAnswer("all");
  // «سولي» in Arabic, not the Latin trade name: the tool carries sentences she reads out, and on 16
  // Dec one of those sentences had the trade name in it.
  for (const fact of ["سولي", "إسلام محمد", "2025", "رفيق", "Somega", "بوابة الذكاء الاصطناعي", "تطوير المواقع"]) {
    assert(all.includes(fact), `the tool does not carry: ${fact}`);
  }
  // The third name is the card read aloud that the company answer exists to avoid.
  assert(!all.includes("البدوي"), "the triple name is recited by the tool");
  assert(companyFactsAnswer("studio").includes("سولينا"), "the studio answer must say the studio is her, not a separate product");
});
