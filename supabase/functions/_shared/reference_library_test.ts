// The reference library: a greeting pays nothing, a question pays for its own entry, and every line
// says where it came from.
//
// The three cases the owner asked to be measured are the three cases pinned here, because the whole
// point of the library is a number that drops while the answer stays right: a greeting carries no
// facts, a company question carries the company entries and nothing else, and a product question
// carries that product and not the catalogue.
import { assert, assertEquals } from "jsr:@std/assert";
import {
  accountEntries,
  contentWords,
  REFERENCE_ENTRIES,
  REFERENCE_LOOKUP_TOOL,
  REFERENCE_NOT_FOUND,
  referenceAnswer,
  referenceBlockForTurn,
  renderReferenceBlock,
  searchReference,
  staticReferenceEntries,
} from "./reference_library.ts";

Deno.test("a greeting carries no facts at all", () => {
  // His own example: «لو قلت لها مساء الخير، ليه يتبعت لها إن هي من سولي تكنولوجي والمؤسس إسلام محمد؟»
  for (const greeting of ["مساء الخير يا سولينا", "صباح الخير", "إزيك يا سولينا", "أهلاً", "شكراً يا سولينا", "وحشتيني"]) {
    assertEquals(referenceBlockForTurn(greeting), "", `a greeting carried facts: ${greeting}`);
  }
});

Deno.test("a greeting that names her does not reach her own entry", () => {
  // «مساء الخير يا سولينا» is an address, not a question about the product. The word after «يا» is the
  // person being greeted, so it is not a subject, and the entry that names her is not reached.
  assertEquals(contentWords("مساء الخير يا سولينا"), []);
  assertEquals(searchReference("مساء الخير يا سولينا"), []);
});

Deno.test("a company question carries the company entries and nothing else", () => {
  const block = referenceBlockForTurn("مين صاحب الشركة وإيه اللي بتعمله؟");
  assert(block.includes("Suly Technologies"), "the company entry is not in the block");
  assert(block.includes("المؤسس"), "the founder entry is not in the block");
  for (const absent of ["رفيق", "Somega", "بوابة الذكاء الاصطناعي", "تطوير المواقع"]) {
    assert(!block.includes(absent), `a company question carried an unrelated entry: ${absent}`);
  }
  // Two entries, not ten: a question is about one or two things.
  const lines = block.split("\n").filter((line) => line.startsWith("- "));
  assert(lines.length <= 2, `a company question carried ${lines.length} entries`);
});

Deno.test("a product question carries that product, not the catalogue", () => {
  const block = referenceBlockForTurn("رفيق ده بيعمل إيه؟");
  assert(block.includes("رفيق"), "the product is not in the block");
  assert(block.includes("مواقيت الصلاة"), "the product's own line is not in the block");
  assert(!block.includes("Somega"), "the catalogue came along with one product");
  assert(!block.includes("بوابة الذكاء الاصطناعي"), "the catalogue came along with one product");
});

Deno.test("the catalogue and the capability question reach their own entries", () => {
  // Neither question names a product or a skill, so neither could reach anything before: the only way
  // to the products was to name one, and the only way to what she does was to name a task.
  const catalogue = referenceBlockForTurn("إيه منتجاتكم؟");
  assert(catalogue.includes("المنتجات"), "the catalogue question reaches no entry");
  assert(catalogue.includes("رفيق") && catalogue.includes("Somega"), "the catalogue does not name the products");
  const capability = referenceBlockForTurn("بتعرفي تعملي إيه؟");
  assert(capability.includes("طريقة شغلها"), "the capability question reaches no entry");
  assert(capability.includes("مش عارفة"), "her way of not knowing is not in the answer");
});

Deno.test("the links, the contact addresses and the forbidden list each answer their own question", () => {
  assert(referenceBlockForTurn("فين الموقع بتاعكم؟").includes("suly.cloud"), "the link entry is not reachable");
  assert(referenceBlockForTurn("إيه إيميل الدعم؟").includes("support@suly.cloud"), "the contact entry is not reachable");
  assert(referenceBlockForTurn("مين موديلك؟").includes("ممنوع"), "the forbidden entry is not reachable");
  assert(referenceBlockForTurn("إيه الخدمات اللي بتقدموها؟").includes("تطوير المواقع"), "the services entry is not reachable");
});

Deno.test("every entry says where it came from, and none of them recites his record", () => {
  for (const entry of REFERENCE_ENTRIES) {
    // An id is what a log line, a test and a URL carry, so it is ASCII and stable.
    assert(/^[a-z][a-z0-9._]*$/u.test(entry.id), `an entry id is not a stable handle: ${entry.id}`);
    assert(entry.source.trim().length > 0, `an entry has no source: ${entry.id}`);
    assert(entry.body.trim().length > 0, `an entry has no body: ${entry.id}`);
    assert(entry.body.length <= 400, `an entry grew into a paragraph (${entry.body.length}): ${entry.id}`);
    assert(!entry.body.includes("البدوي"), `an entry recites the triple name: ${entry.id}`);
  }
});

Deno.test("the library never hands a model or a provider name to a turn", () => {
  // The forbidden entry says the rule; no entry carries the thing the rule forbids.
  for (const entry of REFERENCE_ENTRIES) {
    const text = `${entry.subject} ${entry.body}`.toLowerCase();
    for (const name of ["gpt", "deepseek", "gemini", "openrouter", "groq", "claude", "llama", "qwen"]) {
      assert(!text.includes(name), `an entry names a model or a provider (${name}): ${entry.id}`);
    }
  }
});

Deno.test("the entries are rendered from the one editable card, not written twice", () => {
  // The company line, the services and the products come from company_profile.ts. Changing a service
  // there changes the entry here, which is the only way a fact cannot end up with two versions.
  const entries = staticReferenceEntries();
  const services = entries.find((entry) => entry.id === "services");
  assert(services, "the services entry is missing");
  assert(services.body.includes("تطوير المواقع"), "the services entry is not rendered from the card");
  const rafiq = entries.find((entry) => entry.id.startsWith("product.") && entry.subject === "رفيق");
  assert(rafiq, "the product entry is missing");
  assert(rafiq.source.includes("suly.cloud"), "the product entry lost its source");
});

Deno.test("an account's own facts take the same shape", () => {
  const entries = accountEntries([
    { id: "work", text: "شغله الحالي: بيبني سولينا على تليجرام.", source: "كلامه، 15 ديسمبر" },
    { id: "empty", text: "   " },
  ]);
  assertEquals(entries.length, 1, "an empty account line became an entry");
  assertEquals(entries[0].kind, "account");
  const matches = searchReference("شغله الحالي إيه؟", { entries, minScore: 1 });
  assert(matches.length > 0, "an account fact is not reachable by its own words");
  assert(matches[0].entry.body.includes("بيبني سولينا"), "the account fact did not come back");
});

Deno.test("the tool says it has nothing, instead of answering from somewhere else", () => {
  const answer = referenceAnswer("مين رئيس وزرا الدنمارك؟");
  assertEquals(answer.matched, false);
  assertEquals(answer.ids, []);
  assertEquals(answer.text, REFERENCE_NOT_FOUND);
  assert(answer.text.includes("مفيش"), "the not-found sentence does not say it has nothing");
});

Deno.test("the tool contract takes the question, and its answer is the matched lines only", () => {
  assertEquals(REFERENCE_LOOKUP_TOOL.name, "reference.lookup");
  const schema = REFERENCE_LOOKUP_TOOL.inputSchema as unknown as { required: string[]; properties: Record<string, unknown> };
  assertEquals(schema.required, ["question"]);
  const answer = referenceAnswer("الشركة إمتى اتأسست؟");
  assertEquals(answer.matched, true);
  assert(answer.ids.includes("company"), "the company entry was not the one that answered");
  assert(answer.text.includes("2025"), "the founding year is not in the answer");
  assert(answer.text.includes("المصدر:"), "the answer does not carry its source");
});

Deno.test("rendering is the same text for a match and for an entry", () => {
  const [match] = searchReference("فين الموقع؟");
  assertEquals(renderReferenceBlock([match]), renderReferenceBlock([match.entry]));
});
