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
  assert.ok(companyAnswer().includes(COMPANY_PROFILE.founderName));
  assert.ok(companyAnswer().includes(String(COMPANY_PROFILE.founded)));
  assert.ok(companyAnswer().includes(COMPANY_PROFILE.services[0]));
  assert.ok(companyAnswer().includes(COMPANY_PROFILE.products[0].name));
  assert.equal(siteAnswer(), "الموقع: https://suly.cloud");
  assert.ok(creatorAnswer().includes("2025"));
});

test("a product question is answered from the site's own line, never invented", () => {
  const rafeeq = productAnswer("رفيق بيعمل ايه؟");
  assert.ok(rafeeq?.includes("واتساب"));
  const sumega = productAnswer("ايه هي سوميجا؟");
  assert.equal(sumega, "Somega: تطبيق لقياس سرعة الإنترنت. لسه مش منشور، فمفيش تفاصيل أكتر عنه متاحة دلوقتي.");
  // The studio is Solina itself, not a separate product any more.
  assert.ok(!COMPANY_PROFILE.products.some((product) => product.name === "الاستوديو"));
  assert.ok(productAnswer("الاستوديو بيعمل ايه؟")?.includes("سولينا"));
  // Every product carries the line it came from, so a stale one can be re-read.
  assert.ok(COMPANY_PROFILE.products.every((product) => product.source.length > 0));
  assert.ok(productsBlock().includes("rafeeq.cloud"));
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
  assert.ok(speakerBlock(COMPANY_PROFILE, { isOwner: true }).includes("مؤسس"));
  assert.equal(speakerBlock(COMPANY_PROFILE, { isOwner: false }), "");
});
