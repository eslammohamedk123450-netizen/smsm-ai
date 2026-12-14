import test from "node:test";
import assert from "node:assert/strict";
import { filterModelMentions, mentionsModelOrProvider } from "./identity_filter.ts";
import { assistantAnswer, COMPANY_PROFILE, companyAnswer, creatorAnswer, identityAnswer, productAnswer, productsBlock, siteAnswer, speakerBlock } from "./company_profile.ts";

test("a reply that names a model loses that sentence, not the whole answer", () => {
  const reply = "أنا Gemini 3.6 Flash، نموذج لغوي كبير طورته شركة جوجل (Google).\nأقدر أساعدك في الكتابة والبحث والبرمجة.";
  const filtered = filterModelMentions(reply, identityAnswer());
  assert.equal(filtered.removed, true);
  assert.equal(mentionsModelOrProvider(filtered.text), false);
  assert.ok(filtered.text.includes("الكتابة"));
});

test("an answer that was only about the model becomes the identity answer", () => {
  const filtered = filterModelMentions("أنا Gemini Flash من Google.", identityAnswer());
  assert.equal(filtered.text, identityAnswer());
});

test("a clean answer is left exactly as written", () => {
  const clean = "أنا سولينا، مساعدة Suly Technologies.";
  assert.equal(filterModelMentions(clean, identityAnswer()).text, clean);
  assert.equal(mentionsModelOrProvider(clean), false);
});

test("the identity card answers from one block", () => {
  assert.equal(COMPANY_PROFILE.site, "https://suly.cloud");
  // The card is one short block on purpose: the company, the year, and the founder by two names, with an
  // invitation to ask about a service or a product. It used to read the whole profile aloud - services,
  // products and the third name - and the answer exists to avoid exactly that. The services and products
  // are still there to answer with, in their own blocks, which is what the next assertions check.
  assert.ok(companyAnswer().includes("Suly Technologies"));
  assert.ok(companyAnswer().includes(String(COMPANY_PROFILE.founded)));
  assert.ok(companyAnswer().includes("إسلام محمد"));
  assert.ok(!companyAnswer().includes(COMPANY_PROFILE.founderName), "the card must not read the third name aloud");
  assert.ok(!companyAnswer().includes(COMPANY_PROFILE.services[0]), "the card must not list the services");
  assert.equal(siteAnswer(), "الموقع: https://suly.cloud");
  assert.ok(productsBlock().includes(COMPANY_PROFILE.products[0].name), "the products still have their own block");
  assert.ok(creatorAnswer().includes("2025"));
});

test("a product question is answered from the site's own line, never invented", () => {
  const rafeeq = productAnswer("رفيق بيعمل ايه؟");
  // Rafeeq is the Quran app. The WhatsApp business agent that used to answer here was a different
  // product, and it is the reason «سولينا من صنع مين» once read out the wrong one.
  assert.ok(rafeeq?.includes("قرآن"), "Rafeeq is the Quran app");
  assert.ok(rafeeq?.includes("مواقيت الصلاة"), "with the prayer times");
  assert.ok(!rafeeq?.includes("واتساب"), "the WhatsApp business agent is not Rafeeq");
  const solina = productAnswer("سولينا بتعمل ايه؟");
  assert.ok(solina?.includes("مساعدة"), "Solina is the assistant, and says so");
  assert.ok(!solina?.includes("مواقيت الصلاة"), "the prayer-times line belongs to Rafeeq, not to her");
  const sumega = productAnswer("ايه هي سوميجا؟");
  assert.equal(sumega, "Somega: تطبيق لقياس سرعة الإنترنت. لسه مش منشور، فمفيش تفاصيل أكتر عنه متاحة دلوقتي.");
  // The studio is Solina itself, not a separate product any more.
  assert.ok(!COMPANY_PROFILE.products.some((product) => product.name === "الاستوديو"));
  assert.ok(productAnswer("الاستوديو بيعمل ايه؟")?.includes("سولينا"));
  // Every product carries the line it came from, so a stale one can be re-read.
  assert.ok(COMPANY_PROFILE.products.every((product) => product.source.length > 0));
  assert.ok(productsBlock().includes("solina.suly.cloud"), "each product still carries the line it came from");
});

test("she is the person's assistant, and the company is what she knows", () => {
  assert.ok(identityAnswer().startsWith("أنا سولينا، مساعدتك"));
  assert.ok(!identityAnswer().includes("مساعدة"));
  assert.ok(assistantAnswer().includes("مساعدك"));
  assert.ok(assistantAnswer().includes("مش بوت شركة"));
  // The company is still named when it is the question, just never as the self-description.
  assert.ok(companyAnswer().includes("Suly Technologies"));
  assert.ok(creatorAnswer().includes("اتعملت في"));
  assert.ok(speakerBlock(COMPANY_PROFILE, { isOwner: true }).includes("مش"));
});

test("the owner is known in his own account, and only there", () => {
  const owner = speakerBlock(COMPANY_PROFILE, { isOwner: true });
  // The block says he is the account holder, gives his first name, and forbids the rest: the full name is
  // knowledge she has about him, not a name she reads back at him. The word it uses is «صاحب الحساب»; the
  // old assertion wanted «مؤسس», which the block deliberately no longer says.
  assert.ok(owner.includes("صاحب الحساب"));
  assert.ok(owner.includes("الاسم الأول"));
  assert.ok(owner.includes("ممنوع الاسم الكامل"), "the block must forbid reading the full name aloud");
  assert.ok(owner.includes("ممنوع «يا إسلام»"), "the block must forbid opening the reply with his name");
  // And it exists nowhere else: an account that is not his gets nothing at all.
  assert.equal(speakerBlock(COMPANY_PROFILE, { isOwner: false }), "");
});
