import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSulyIdentityContext,
  COMPANY_ANSWER_TEXT,
  CREATOR_ANSWER_TEXT,
  carriesChannelNote,
  doubtfulTranscriptDirective,
  getGreetingAnswer,
  withoutChannelNotes,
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

test("she knows her own name and is not one of the company's products", () => {
  const context = buildSulyIdentityContext(false);
  assert.ok(context.systemPrompt.includes("أنت سولينا"));
  assert.ok(context.systemPrompt.includes("لو ناداك المستخدم «سولينا»"));
  assert.ok(context.systemPrompt.includes("لا تصفي نفسك كتطبيق"));
  assert.ok(context.systemPrompt.includes("رفيق"));
  assert.equal(context.systemPrompt.includes("أنت SULY"), false);
});

test("a greeting on its own gets a greeting, and a request is never swallowed", () => {
  assert.ok(getGreetingAnswer("سولينا مساء الخير عاملة ايه الاخبار", 20)?.includes("مساء النور"));
  assert.ok(getGreetingAnswer("مساء الخير", 20)?.includes("مساء النور"));
  assert.ok(getGreetingAnswer("صباح الخير يا سولينا", 9)?.includes("صباح النور"));
  assert.ok(getGreetingAnswer("ازيك", 9)?.includes("الحمد لله"));
  assert.ok(getGreetingAnswer("السلام عليكم", 9));
  assert.equal(getGreetingAnswer("مساء الخير، ابعت إيميل لسامي", 20), null);
  assert.equal(getGreetingAnswer("سولينا اعملي جدول مذاكرة", 20), null);
  assert.equal(getGreetingAnswer("من أنت؟", 20), null);
  assert.equal(getGreetingAnswer("اقرأ آخر إيميل في الجيميل", 20), null);
});

test("the how-are-you forms he actually uses are greetings too", () => {
  // Typed at 19:35 and spoken at 19:35: neither took the greeting path, because the list only had
  // "ايه الاخبار" with the ه. The text turn got a lucky model answer; the voice turn, which carries
  // the channel's doubt note, was answered from retrieved memory.
  for (const said of ["اي الاخبار", "أي الأخبار؟", "اخبارك ايه", "إيه أخبارك", "ايه اخبارك", "ازي اخبارك"]) {
    assert.equal(getGreetingAnswer(said, 20), "الحمد لله تمام 😊 وإنت عامل إيه؟", said);
  }
  // Still not a greeting when it carries a request.
  assert.equal(getGreetingAnswer("اي الاخبار، ابعت إيميل لسامي", 20), null);
  assert.equal(getGreetingAnswer("اخبارك ايه في المشروع اللي بعته", 20), null);
});

test("a doubtful transcript is marked, and is told to ask instead of reciting", () => {
  const note = "\n\n[ملاحظة من القناة: الرسالة دي جاية من تسجيل صوتي والتفريغ مش مؤكد (ثقة 62%). لو مش متأكد إنك سمعت صح، اسأله «قصدك كذا؟» واستنى ردّه، ومتنفذش أي حاجة قبل ما يأكد.]";
  assert.equal(carriesChannelNote("مساء الخير"), false);
  assert.equal(carriesChannelNote("مساء الخير" + note), true);
  assert.equal(doubtfulTranscriptDirective("اقرأ آخر إيميل"), null);
  const directive = doubtfulTranscriptDirective("حاجة مش مفهومة" + note);
  assert.ok(directive);
  // The three things the model must not do with an uncertain transcript.
  assert.ok(directive.includes("قصدك كذا"));
  assert.ok(directive.includes("متوصفش نفسك"));
  assert.ok(directive.includes("منتجات التطبيق"));
  // And a greeting with the note on it is still answered as a greeting, not as a request.
  assert.equal(getGreetingAnswer("اي الاخبار" + note, 20), "الحمد لله تمام 😊 وإنت عامل إيه؟");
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
  assert.ok(IDENTITY_ANSWER_TEXT.includes("أنا سولينا، مساعدتك"));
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

test("a spoken greeting still lands, with the channel's doubt note on it", () => {
  const spoken = "سولينا مساء الخير عاملة ايه الاخبار";
  const noted = `${spoken}\n\n[ملاحظة من القناة: الرسالة دي جاية من تسجيل صوتي والتفريغ مش مؤكد (ثقة 0.4)]`;
  assert.equal(withoutChannelNotes(noted), spoken);
  assert.ok(getGreetingAnswer(noted, 20)?.includes("مساء النور"));
  assert.ok(getGreetingAnswer(spoken, 20)?.includes("مساء النور"));
  // A note on a real request changes nothing about it.
  const request = "ابعت إيميل لسامي\n\n[ملاحظة من القناة: التفريغ مش مؤكد]";
  assert.equal(withoutChannelNotes(request), "ابعت إيميل لسامي");
  assert.equal(getGreetingAnswer(request, 20), null);
});
