import test from "node:test";
import assert from "node:assert/strict";
import { answerCompanyTurn } from "./company_tiers.ts";
import { COMPANY } from "./company_truth.ts";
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
  assert.deepEqual(context.userMetadata, { badges: [] });
});

test("she knows her own name and is not one of the company's products", () => {
  const context = buildSulyIdentityContext(false);
  assert.ok(context.systemPrompt.includes("أنت سولينا"));
  assert.ok(context.systemPrompt.includes("لو ناداك المستخدم «سولينا»"));
  assert.ok(context.systemPrompt.includes("لا تصفي نفسك كتطبيق"));
  assert.ok(context.systemPrompt.includes("رفيق"));
  assert.equal(context.systemPrompt.includes("أنت SULY"), false);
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
  // A company question is not answered by this card any more: `company_tiers` answers it, from his own
  // record for his company and from the truth block for Suly, so the two can never be confused again.
  // The confusion is what made «الشركة بتاعتي اسمها ايه» come back as «Suly Technologies».
  assert.equal(getIdentityAnswer("شركة Suly-Technologies دي بتاعة مين؟"), null);
  assert.equal(getIdentityAnswer("كلمني عن Suly-Technologies"), null);
  assert.equal(getIdentityAnswer("مين مؤسس الشركة؟"), null);
  const sulySide = answerCompanyTurn("كلمني عن Suly-Technologies", null, null).answer ?? "";
  assert.ok(sulySide.includes(COMPANY.name), "Suly's answer names the company");
  assert.ok(sulySide.includes(COMPANY.founder), "and the founder");
  assert.ok(sulySide.includes(String(COMPANY.founded)), "and the year it was founded");
  assert.ok(IDENTITY_ANSWER_TEXT.includes("أنا سولينا، مساعدتك"));
  assert.ok(!IDENTITY_ANSWER_TEXT.includes("مساعدة Suly"));
  assert.equal(getIdentityAnswer("انت تبع مين؟"), getIdentityAnswer("انت مساعد مين؟"));
  assert.equal(getIdentityAnswer("انت مساعد مين؟"), getIdentityAnswer("انت بوت شركة ايه؟"));
  assert.ok(getIdentityAnswer("انت تبع مين؟")?.includes("مساعدك"));
  assert.ok(CREATOR_ANSWER_TEXT.includes("إسلام محمد"));
  assert.ok(COMPANY_ANSWER_TEXT.includes("Suly Technologies"));
  assert.ok(COMPANY_ANSWER_TEXT.includes("2025"));
  assert.ok(COMPANY_ANSWER_TEXT.includes("إسلام محمد"));
  // The site is its own question now, so it is asserted where it lives instead of dropped.
  assert.ok(getIdentityAnswer("ابعتلي لينك الموقع")?.includes("suly.cloud"), "the site answer carries the site");
  assert.ok(!COMPANY_ANSWER_TEXT.includes("الاستوديو"));
  // Rafeeq is the Quran app; the WhatsApp business agent was a different product, and saying so
  // here was the swapped fact that made «سولينا من صنع مين» read out the wrong one.
  assert.ok(getIdentityAnswer("رفيق بيعمل ايه؟")?.includes("قرآن"), "Rafeeq answers with the Quran");
  assert.ok(!getIdentityAnswer("رفيق بيعمل ايه؟")?.includes("واتساب"), "and never with the WhatsApp agent");
  assert.equal(getIdentityAnswer("ايه هي سوميجا؟"), "Somega: تطبيق لقياس سرعة الإنترنت. لسه مش منشور، فمفيش تفاصيل أكتر عنه متاحة دلوقتي.");
  // The agent-mode route keeps its own answer even though the app's name is in the question.
  assert.equal(getIdentityAnswer("إزاي أفعل وضع الوكيل في سولينا؟"), null);
  assert.equal(INACTIVE_UNKNOWN_ANSWER, "لا أملك معلومات حول ذلك.");
});

test("verified Agent mode answers explain the actual composer toggle", () => {
  const activation = getSulyProductAnswer("إزاي أفعل وضع الوكيل؟");
  // The composer has no agent switch, so the answer must not send him looking for one: it says the
  // router decides per message. Naming a button here is the failure the followup test also guards.
  assert.ok(activation?.includes("مفيش زرار"), "the answer says there is no button");
  assert.ok(activation?.includes("لكل رسالة"), "and who decides instead");
  assert.equal(/زر «/.test(activation ?? ""), false, "no button name in the activation answer");
  const explanation = getSulyProductAnswer("يعني إيه وضع الوكيل؟");
  assert.ok(explanation?.includes("تنفّذ المهمة بنفسها"), "it explains what the mode actually does");
  assert.ok(explanation?.includes("مفيش زرار"), "and that no switch turns it on");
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
  assert.ok(/مساعدتك|أساعدك/.test(IDENTITY_ANSWER_TEXT), "she describes herself as his assistant");
  assert.ok(IDENTITY_ANSWER_TEXT.length < 200);
  assert.equal(IDENTITY_ANSWER_TEXT.includes("\n"), false);
});

test("the served prompt asks for plain text a chat can show, not markdown", () => {
  // The answer the person reads is written by this prompt and shown as text, so the prompt may not
  // ask for anything a plain chat surface would print as symbols: no hash heading, no asterisk
  // emphasis, no fenced code block for code, no markdown table.
  for (const agentMode of [false, true]) {
    const prompt = buildSulyIdentityContext(agentMode, { isOwner: false }).systemPrompt;
    assert.equal(/(^|\n)\s{0,3}#{1,6}\s+\S/.test(prompt), false, `agent=${agentMode}: the prompt asks for a hash heading`);
    assert.equal(prompt.includes("**"), false, `agent=${agentMode}: the prompt asks for asterisk emphasis`);
    assert.equal(/\|\s*:?-{2,}/.test(prompt), false, `agent=${agentMode}: the prompt asks for a markdown table`);
    assert.equal(/markdown/i.test(prompt), false, `agent=${agentMode}: the prompt names markdown as the format`);
    assert.equal(
      /```(?:bash|sh|shell|zsh|js|jsx|ts|tsx|javascript|typescript|python|py|json|sql|html|css|text|plain|console|diff)/i.test(prompt),
      false,
      `agent=${agentMode}: the prompt asks for a fenced code block`,
    );
  }
});

test("the component blocks the surface renders as cards are still asked for", () => {
  // A chart, a flow, a dashboard and the agent-activation card are a protocol the app parses into a
  // component, not markdown for reading. Plain text must not cost the product its cards.
  for (const agentMode of [false, true]) {
    const prompt = buildSulyIdentityContext(agentMode, { isOwner: false }).systemPrompt;
    assert.ok(prompt.includes("كتلة chart"), `agent=${agentMode}: the chart block is gone`);
    assert.ok(prompt.includes("كتلة flow"), `agent=${agentMode}: the flow block is gone`);
    assert.ok(prompt.includes("كتلة dashboard"), `agent=${agentMode}: the dashboard block is gone`);
    assert.ok(prompt.includes("كتلة agent") || prompt.includes("وضع الوكيل نشط"), `agent=${agentMode}: the agent card is gone`);
  }
});

// 13 Dec 19:21: a fenced ```agent block reached his Telegram chat as raw JSON.
test("a surface without the agent card is never told to emit one", () => {
  const telegram = buildSulyIdentityContext(false, { isOwner: true, name: "Admin" }, { canOfferAgentCard: false });
  const joined = JSON.stringify(telegram);
  assert.equal(joined.includes("```agent"), false, "no card instruction on a surface with no card");
  assert.equal(joined.includes("ممنوع تكتب أي كود أو JSON"), true, "and a plain rule against any code or JSON");
  const app = buildSulyIdentityContext(false, { isOwner: true, name: "Admin" });
  assert.equal(JSON.stringify(app).includes("```agent"), true, "the app still gets the card it can render");
});
