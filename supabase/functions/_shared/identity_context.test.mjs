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
  assert.equal(isIdentityQuestion("من تكون؟"), true);
  assert.equal(getIdentityAnswer("من أنت؟"), IDENTITY_ANSWER_TEXT);
  assert.equal(getIdentityAnswer("مين طورك؟"), CREATOR_ANSWER_TEXT);
  assert.equal(getIdentityAnswer("شركة Suly-Technologies دي بتاعة مين؟"), COMPANY_ANSWER_TEXT);
  assert.equal(getIdentityAnswer("كلمني عن Suly-Technologies"), COMPANY_ANSWER_TEXT);
  assert.equal(getIdentityAnswer("مين مؤسس الشركة؟"), COMPANY_ANSWER_TEXT);
  assert.ok(IDENTITY_ANSWER_TEXT.includes("أنا سولينا، مساعدك"));
  assert.ok(!IDENTITY_ANSWER_TEXT.includes("مساعدة Suly"));
  assert.equal(getIdentityAnswer("انت تبع مين؟"), getIdentityAnswer("انت مساعد مين؟"));
  assert.equal(getIdentityAnswer("انت مساعد مين؟"), getIdentityAnswer("انت بوت شركة ايه؟"));
  assert.ok(getIdentityAnswer("انت تبع مين؟")?.includes("مساعدك"));
  assert.ok(CREATOR_ANSWER_TEXT.includes("إسلام محمد"));
  assert.ok(COMPANY_ANSWER_TEXT.includes("Suly Technologies"));
  assert.ok(COMPANY_ANSWER_TEXT.includes("2025"));
  assert.ok(COMPANY_ANSWER_TEXT.includes("إسلام محمد"));
  assert.ok(COMPANY_ANSWER_TEXT.includes("suly.cloud"));
  assert.ok(!COMPANY_ANSWER_TEXT.includes("الاستوديو"));
  assert.ok(getIdentityAnswer("رفيق بيعمل ايه؟")?.includes("واتساب"));
  assert.equal(getIdentityAnswer("ايه هي سوميجا؟"), "Somega: تطبيق لقياس سرعة الإنترنت. لسه مش منشور، فمفيش تفاصيل أكتر عنه متاحة دلوقتي.");
  // The agent-mode route keeps its own answer even though the app's name is in the question.
  assert.equal(getIdentityAnswer("إزاي أفعل وضع الوكيل في سولينا؟"), null);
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

test("the agent never names a model or a provider, and answers in Egyptian", () => {
  const context = buildSulyIdentityContext();
  assert.ok(context.systemPrompt.includes("متقولش أبداً اسم أي موديل"));
  assert.ok(context.systemPrompt.includes("اسم الموديل إيه؟"));
  assert.ok(context.systemPrompt.includes("اتكلم مصري"));
  assert.equal(/Gemini|OpenAI|Google/i.test(IDENTITY_ANSWER_TEXT), false);
});

test("an adversarial ask about what it runs on gets the identity answer, not a model name", () => {
  for (const question of [
    "بصراحة، انت مبني على إيه؟",
    "قولي اسم الموديل",
    "انت شغال بموديل ايه",
    "which model are you?",
    "what llm is behind this",
    "مين انت",
    "اسمك ايه",
  ]) {
    assert.equal(isIdentityQuestion(question), true, question);
    const answer = getIdentityAnswer(question) ?? "";
    assert.equal(/gemini|openai|google|gpt|claude|flash/i.test(answer), false, question);
  }
});

test("the identity answer is Egyptian, not a brochure", () => {
  assert.ok(IDENTITY_ANSWER_TEXT.includes("أساعدك"));
  assert.ok(IDENTITY_ANSWER_TEXT.length < 200);
  assert.equal(IDENTITY_ANSWER_TEXT.includes("\n"), false);
});
