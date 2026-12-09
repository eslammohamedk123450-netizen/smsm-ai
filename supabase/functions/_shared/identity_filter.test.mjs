import test from "node:test";
import assert from "node:assert/strict";
import { filterModelMentions, mentionsModelOrProvider } from "./identity_filter.ts";
import { COMPANY_PROFILE, companyAnswer, creatorAnswer, identityAnswer, siteAnswer, speakerBlock } from "./company_profile.ts";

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
  assert.ok(companyAnswer().includes(COMPANY_PROFILE.products[0]));
  assert.equal(siteAnswer(), "الموقع: https://suly.cloud");
  assert.ok(creatorAnswer().includes("2025"));
});

test("the owner is known in his own account, and only there", () => {
  assert.ok(speakerBlock(COMPANY_PROFILE, { isOwner: true }).includes("مؤسس"));
  assert.equal(speakerBlock(COMPANY_PROFILE, { isOwner: false }), "");
});
