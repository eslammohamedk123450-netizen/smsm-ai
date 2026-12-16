import test from "node:test";
import assert from "node:assert/strict";
import { filterModelMentions, mentionsModelOrProvider } from "./identity_filter.ts";
import { assistantAnswer, COMPANY_PROFILE, companyAnswer, creatorAnswer, identityAnswer, productsBlock, siteAnswer, speakerBlock } from "./company_profile.ts";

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
  // The card is one short block on purpose: the company in Arabic and the founder by two names, with an
  // invitation to ask about a service or a product. It used to read the whole profile aloud - services,
  // products and the third name - and the answer exists to avoid exactly that. The services and products
  // are still there to answer with, in their own blocks, which is what the next assertions check.
  //
  // Two things left this card on 16 Dec: the Latin trade name, which sat in the middle of an Arabic
  // sentence, and the founding year, which answered «إيه هي سولي؟» with a date nobody asked for. The
  // year still has an answer, in the reference entry that owns it.
  assert.ok(companyAnswer().includes("سولي"));
  assert.ok(!companyAnswer().includes("Suly Technologies"), "the trade name is in a sentence she says");
  assert.ok(!companyAnswer().includes(String(COMPANY_PROFILE.founded)), "the year is back in the card");
  assert.ok(companyAnswer().includes("إسلام محمد"));
  assert.ok(!companyAnswer().includes(COMPANY_PROFILE.founderName), "the card must not read the third name aloud");
  assert.ok(!companyAnswer().includes(COMPANY_PROFILE.services[0]), "the card must not list the services");
  assert.equal(siteAnswer(), "الموقع: https://suly.cloud");
  assert.ok(productsBlock().includes(COMPANY_PROFILE.products[0].name), "the products still have their own block");
  // The year is not in the answer about who made her either, for the same reason: it was read to a
  // new account on 16 Dec that had asked what the company is, and had not asked when it started.
  assert.ok(!creatorAnswer().includes(String(COMPANY_PROFILE.founded)), "the year is back in the creator answer");
});

test("the product lines are the source, and the studio is not a product row", () => {
  // The function that matched a question to a product is gone with the canned layer. What has to stay
  // true is the data it answered from: Rafeeq is the Quran app and not the WhatsApp agent, she is the
  // assistant, Somega is unpublished, and the studio is her rather than a fifth product.
  const rafeeq = COMPANY_PROFILE.products.find((product) => product.name === "رفيق");
  assert.ok(rafeeq?.what.includes("قرآن"), "Rafeeq is the Quran app");
  assert.ok(rafeeq?.what.includes("مواقيت الصلاة"), "with the prayer times");
  assert.ok(!rafeeq?.what.includes("واتساب"), "the WhatsApp business agent is not Rafeeq");
  const solina = COMPANY_PROFILE.products.find((product) => product.name === "سولينا");
  assert.ok(solina?.what.includes("مساعدة"), "Solina is the assistant, and says so");
  assert.ok(!solina?.what.includes("مواقيت الصلاة"), "the prayer-times line belongs to Rafeeq, not to her");
  assert.ok(solina?.aliases.includes("سولي"), "«سولي» is one of her names");
  const sumega = COMPANY_PROFILE.products.find((product) => product.name === "Somega");
  assert.equal(sumega?.unpublished, true, "Somega is still unpublished");
  assert.ok(!COMPANY_PROFILE.products.some((product) => product.name === "الاستوديو"));
  assert.ok(COMPANY_PROFILE.products.every((product) => product.source.length > 0));
  assert.ok(productsBlock().includes("solina.suly.cloud"), "each product still carries the line it came from");
});

test("she is the person's assistant, and the company is what she knows", () => {
  assert.ok(identityAnswer().startsWith("أنا سولينا، مساعدتك"));
  assert.ok(!identityAnswer().includes("مساعدة"));
  assert.ok(assistantAnswer().includes("مساعدك"));
  assert.ok(assistantAnswer().includes("مش بوت شركة"));
  // The company is still named when it is the question, just never as the self-description.
  assert.ok(companyAnswer().includes("سولي"));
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
