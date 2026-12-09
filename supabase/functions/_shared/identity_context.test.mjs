import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSulyIdentityContext,
  COMPANY_ANSWER_TEXT,
  CREATOR_ANSWER_TEXT,
  getIdentityAnswer,
  getSulyProductAnswer,
  IDENTITY_ANSWER_TEXT,
  INACTIVE_UNKNOWN_ANSWER,
  isIdentityQuestion,
} from "./identity_context.ts";

test("سولينا identity remains consistent, useful, and professional", () => {
  const context = buildSulyIdentityContext();
  assert.ok(context.systemPrompt.includes("هوية ثابتة"));
  assert.ok(context.systemPrompt.includes("لا تكرر التحية"));
  assert.ok(context.systemPrompt.includes("الرسوم البيانية والمخططات"));
  assert.ok(context.systemPrompt.includes("Dashboard"));
  assert.ok(context.systemPrompt.includes("زر «وكيل»"));
  assert.deepEqual(context.userMetadata, { badges: [] });
});

test("Agent guidance reflects the actual execution mode", () => {
  const inactive = buildSulyIdentityContext(false);
  assert.ok(inactive.systemPrompt.includes("كتلة agent"));
  const active = buildSulyIdentityContext(true);
  assert.ok(active.systemPrompt.includes("وضع الوكيل نشط"));
  assert.equal(active.systemPrompt.includes("اعرض بطاقة تفعيل داخل الرد"), false);
});

test("identity query and company answers are deterministic", () => {
  assert.equal(isIdentityQuestion("من أنت؟"), true);
  assert.equal(isIdentityQuestion("من انت"), true);
  assert.equal(isIdentityQuestion("من تكون؟"), false);
  assert.equal(getIdentityAnswer("من أنت؟"), IDENTITY_ANSWER_TEXT);
  assert.equal(getIdentityAnswer("مين طورك؟"), CREATOR_ANSWER_TEXT);
  assert.equal(getIdentityAnswer("شركة Suly-Technologies دي بتاعة مين؟"), COMPANY_ANSWER_TEXT);
  assert.equal(getIdentityAnswer("كلمني عن Suly-Technologies"), COMPANY_ANSWER_TEXT);
  assert.equal(getIdentityAnswer("مين مؤسس الشركة؟"), COMPANY_ANSWER_TEXT);
  assert.ok(IDENTITY_ANSWER_TEXT.includes("أنا سولينا"));
  assert.ok(CREATOR_ANSWER_TEXT.includes("المهندس إسلام محمد البدوي"));
  assert.equal(COMPANY_ANSWER_TEXT, "Suly-Technologies شركة تقنية تعمل على تطوير منتجات وبرمجيات وحلول ذكاء اصطناعي.");
  assert.equal(INACTIVE_UNKNOWN_ANSWER, "لا أملك معلومات حول ذلك.");
});

test("verified Agent mode answers explain the actual composer toggle", () => {
  const activation = getSulyProductAnswer("إزاي أفعل وضع الوكيل؟");
  assert.ok(activation?.includes("زر «وكيل»"));
  assert.ok(activation?.includes("زر +"));
  assert.ok(activation?.includes("مرة أخرى"));
  const explanation = getSulyProductAnswer("يعني إيه وضع الوكيل؟");
  assert.ok(explanation?.includes("نمط التنفيذ"));
  assert.ok(getSulyProductAnswer("اشرح لي وضع الوكيل"));
  assert.ok(getSulyProductAnswer("How do I turn on Agent mode?"));
});
