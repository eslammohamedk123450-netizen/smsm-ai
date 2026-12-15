import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSulyIdentityContext,
  IDENTITY_ANSWER_TEXT,
} from "./identity_context.ts";

test("سولينا identity remains consistent, useful, and professional", () => {
  const context = buildSulyIdentityContext();
  assert.ok(context.systemPrompt.includes("هوية ثابتة"));
  assert.ok(context.systemPrompt.includes("مبتكرريش الترحيب في نفس المحادثة"));
  assert.ok(context.systemPrompt.includes("الرسوم البيانية والمخططات"));
  assert.ok(context.systemPrompt.includes("Dashboard"));
  assert.deepEqual(context.userMetadata, { badges: [] });
});

// The phrases below are the identity block's own words, so they move when it is said in Egyptian:
// that rewrite is the point of the identity commit, not a change to what she knows. Same for the
// block names in the card test - the fences ```chart/```flow/```dashboard are what the app parses,
// and "بلوك" is the same instruction as "كتلة".
test("she knows her own name and is not one of the company's products", () => {
  const context = buildSulyIdentityContext(false);
  assert.ok(context.systemPrompt.includes("نتي سولينا"));
  assert.ok(context.systemPrompt.includes("لو ناداك «سولينا»"));
  assert.ok(context.systemPrompt.includes("ما توصفيش نفسك كتطبيق"));
  assert.ok(context.systemPrompt.includes("رفيق"));
  assert.equal(context.systemPrompt.includes("أنت SULY"), false);
});

test("Agent guidance reflects the actual execution mode", () => {
  const inactive = buildSulyIdentityContext(false);
  assert.ok(inactive.systemPrompt.includes("كتلة agent"));
  const active = buildSulyIdentityContext(true);
  assert.ok(active.systemPrompt.includes("وضع الوكيل شغال"));
  assert.equal(active.systemPrompt.includes("اعرض بطاقة تفعيل داخل الرد"), false);
});

test("the agent never names a model or a provider, and answers in Egyptian", () => {
  const context = buildSulyIdentityContext();
  assert.ok(context.systemPrompt.includes("متقولش أبداً اسم أي موديل"));
  assert.ok(context.systemPrompt.includes("اسم الموديل إيه؟"));
  assert.ok(context.systemPrompt.includes("اتكلم مصري"));
  assert.equal(/Gemini|OpenAI|Google/i.test(IDENTITY_ANSWER_TEXT), false);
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
    // The fence is what the app parses, not the Arabic word for it: the prompt may say «بلوك» or
    // «كتلة» and the card still renders, but the fence name is the protocol.
    assert.ok(prompt.includes("```chart"), `agent=${agentMode}: the chart block is gone`);
    assert.ok(prompt.includes("```flow"), `agent=${agentMode}: the flow block is gone`);
    assert.ok(prompt.includes("```dashboard"), `agent=${agentMode}: the dashboard block is gone`);
    assert.ok(prompt.includes("كتلة agent") || prompt.includes("وضع الوكيل شغال"), `agent=${agentMode}: the agent card is gone`);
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
