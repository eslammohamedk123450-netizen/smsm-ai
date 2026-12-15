import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSulyIdentityContext,
  IDENTITY_ANSWER_TEXT,
  INACTIVE_UNKNOWN_ANSWER,
} from "./identity_context.ts";
import { EGYPTIAN_PERSONA_LAYER } from "./egyptian_persona.ts";

// What reaches the model is the identity prompt plus the persona layer, and the split is the point:
// the prompt carries the strings a person must read verbatim and the block shapes a client parses,
// and the layer carries the laws. These tests hold that split, not the words of any one rule.
const COMPOSED = `${buildSulyIdentityContext(false, { isOwner: true, name: "Admin" }).systemPrompt}\n\n${EGYPTIAN_PERSONA_LAYER}`;

test("the identity prompt carries the strings and the shapes, and the laws are elsewhere", () => {
  const context = buildSulyIdentityContext();
  assert.ok(context.systemPrompt.includes("الأجوبة دي بتتقال بالحرف"), "the verbatim answers are here");
  assert.ok(context.systemPrompt.includes("كتلة chart"), "the chart shape is here");
  assert.ok(context.systemPrompt.includes("كتلة dashboard"), "the dashboard shape is here");
  assert.deepEqual(context.userMetadata, { badges: [] });
  // One rule, one place: the laws are the persona layer's, and the prompt does not restate them.
  assert.ok(EGYPTIAN_PERSONA_LAYER.includes("بتستني كلمته"), "the laws are in the layer");
  assert.equal(context.systemPrompt.includes("بتستني كلمته"), false, "the prompt does not carry a second copy");
});

test("she knows her own name and is not one of the company's products", () => {
  const context = buildSulyIdentityContext(false);
  assert.ok(context.systemPrompt.includes("سولينا"), "her name is in the answer she gives");
  // The products left this prompt on 15 Dec with the rest of the facts: they are entries in the
  // reference library, and they reach a turn only when the turn is about them. What the prompt keeps
  // is where to read them.
  assert.equal(context.systemPrompt.includes("رفيق"), false, "a product is still riding in the prompt");
  assert.ok(context.systemPrompt.includes("كلها في المرجع"), "the prompt does not say where the facts are");
  assert.equal(context.systemPrompt.includes("أنت SULY"), false);
  assert.ok(COMPOSED.includes("انت سولينا"), "the layer names her");
  assert.ok(COMPOSED.includes("مش بوت شركة"), "and keeps her out of the company's mouth");
});

test("Agent guidance reflects the actual execution mode", () => {
  const inactive = buildSulyIdentityContext(false);
  assert.ok(inactive.systemPrompt.includes("كتلة agent"));
  const active = buildSulyIdentityContext(true);
  assert.ok(active.systemPrompt.includes("وضع الوكيل نشط"));
  assert.equal(active.systemPrompt.includes("اعرض بطاقة تفعيل داخل الرد"), false);
});

test("the agent never names a model or a provider, and answers in Egyptian", () => {
  assert.ok(EGYPTIAN_PERSONA_LAYER.includes("مفيش اسم موديل"), "law 7 forbids the model name");
  assert.ok(EGYPTIAN_PERSONA_LAYER.includes("مصري زي ما هو بيتكلم"), "law 6 is the dialect");
  assert.equal(/Gemini|OpenAI|Google/i.test(IDENTITY_ANSWER_TEXT), false);
  assert.equal(/Gemini|OpenAI|Anthropic|Groq/i.test(COMPOSED), false, "the composed prompt names no provider");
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
