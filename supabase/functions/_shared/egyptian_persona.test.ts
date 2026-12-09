import {
  applyEgyptianPersona,
  detectEgyptianDrift,
  EGYPTIAN_PERSONA_LAYER,
  EGYPTIAN_PERSONA_MARKER,
  hasEgyptianPersona,
} from "./egyptian_persona.ts";

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

Deno.test("persona layer: basic public chat with no system prompt still gets one", () => {
  const messages = [{ role: "user", content: "ازيك" }];
  const out = applyEgyptianPersona(messages);
  assert(out.length === 2, "a system message must be added when the caller sent none");
  assert(out[0].role === "system", "the layer must lead the conversation");
  assert(String(out[0].content).includes(EGYPTIAN_PERSONA_MARKER), "the layer must carry its marker");
  assert(out[1].content === "ازيك", "the user turn must survive untouched");
});

Deno.test("persona layer: an existing product prompt keeps its text and gets the layer after it", () => {
  const messages = [
    { role: "system", content: "أنت SULY، مساعد ذكاء اصطناعي واحد بهوية ثابتة." },
    { role: "user", content: "اعمل لي خطة" },
  ];
  const out = applyEgyptianPersona(messages);
  const system = String(out[0].content);
  assert(system.startsWith("أنت SULY"), "the product prompt must stay first");
  assert(system.includes("هوية ثابتة"), "the product prompt must not be rewritten");
  assert(system.trimEnd().endsWith(EGYPTIAN_PERSONA_LAYER.trimEnd()), "the layer must come last, as the final word on style");
});

Deno.test("persona layer: applying it twice never stacks a second copy", () => {
  const once = applyEgyptianPersona([{ role: "system", content: "قواعد" }, { role: "user", content: "هاي" }]);
  const twice = applyEgyptianPersona(once);
  const occurrences = String(twice[0].content).split(EGYPTIAN_PERSONA_MARKER).length - 1;
  assert(occurrences === 1, `the marker appeared ${occurrences} times`);
  assert(hasEgyptianPersona(twice), "the layer must be detected after application");
});

Deno.test("persona layer: the caller's array is not mutated", () => {
  const messages = [{ role: "system", content: "قواعد" }];
  applyEgyptianPersona(messages);
  assert(messages.length === 1, "the input array must not gain a message");
  assert(String(messages[0].content) === "قواعد", "the input system message must not be rewritten");
});

Deno.test("persona layer: multimodal system content receives a text part, not a broken string", () => {
  const messages = [{ role: "system", content: [{ type: "text", text: "قواعد" }] }, { role: "user", content: "ازيك" }];
  const out = applyEgyptianPersona(messages as any);
  const parts = out[0].content as Array<{ type: string; text?: string }>;
  assert(Array.isArray(parts), "content parts must stay an array");
  assert(parts.length === 2, "the layer must be appended as one more part");
  assert(String(parts[0].text) === "قواعد", "the original part must be preserved");
  assert(String(parts[1].text).includes(EGYPTIAN_PERSONA_MARKER), "the appended part must be the layer");
});

Deno.test("persona layer: it knows its own name and keeps it out of the way", () => {
  assert(EGYPTIAN_PERSONA_LAYER.includes("سولينا"), "the layer must name سولينا");
  assert(EGYPTIAN_PERSONA_LAYER.includes("Solina"), "the Latin spelling must appear next to it");
  assert(/ما تعرّفش بنفسك في أول كل رد/u.test(EGYPTIAN_PERSONA_LAYER), "the layer must forbid leading every reply with the name");
});

Deno.test("persona layer: it names no model and no provider", () => {
  const forbidden = /gemini|openai|anthropic|claude|gpt|flash|deepseek|mistral|groq|openrouter|cohere|xai|perplexity|together/i;
  assert(!forbidden.test(EGYPTIAN_PERSONA_LAYER), "the layer must be model- and provider-agnostic");
});

Deno.test("drift guard: فصحى prose is caught", () => {
  const formal = "يمكنك استخدام هذا الأمر لتشغيل الخادم. سوف تحتاج أولاً إلى تثبيت الحزم، لذلك يجب عليك تنفيذ الأمر التالي. بالإضافة إلى ذلك، هذه الخطوة تتيح لك ضبط الإعدادات قبل التشغيل النهائي.";
  const report = detectEgyptianDrift(formal);
  assert(!report.ok, "فصحى prose must not pass");
  assert(report.verdict === "formal", `expected formal, got ${report.verdict}`);
  assert(report.formalStrong.length >= 3, `expected the formal function words to be named, got ${report.formalStrong.join(", ")}`);
  assert(report.dialectPer100 === 0, "فصحى prose carries no dialect tokens");
});

Deno.test("drift guard: a warm Egyptian technical answer passes with a high dialect density", () => {
  const good = "بص، المشكلة إن الـ server مش شغال عندك. جرب تعمل restart للـ API الأول، وبعدين قولي ظهرلك إيه في اللوج. غالبًا الـ deploy اللي فات ما خدش الـ environment variables الجديدة، وده اللي مبوّظ الـ connection.";
  const report = detectEgyptianDrift(good);
  assert(report.ok, `expected a clean report, got ${report.verdict} on ${report.formalStrong.join(", ")}`);
  assert(report.dialectPer100 >= 8, `dialect density must be reported, got ${report.dialectPer100}`);
});

Deno.test("drift guard: one فصحى slip inside dense dialect is not called drift", () => {
  const mixed = "بص، لو الـ build بيفشل عندك، تأكد من إن الملف موجود في الـ repo. مش عارف ليه بس جرّب كده وقولي عمل إيه.";
  const report = detectEgyptianDrift(mixed);
  assert(report.formalStrong.length === 1, "the single slip must still be reported");
  assert(report.ok, "one slip inside a warm answer is a slip, not drift");
});

Deno.test("drift guard: caricature is caught", () => {
  const caricature = "يا معلم والله العظيم الموضوع بسيط خالص، بص يا باشا انت محتاج تعمل restart للـ server وبعدها كل حاجة هتبقى تمام يا صاحبي، ما تقلقش خالص.";
  const report = detectEgyptianDrift(caricature);
  assert(!report.ok, "caricature must not pass");
  assert(report.verdict === "caricature", `expected caricature, got ${report.verdict}`);
});

Deno.test("drift guard: chat-alphabet Arabic written in Latin letters is caricature", () => {
  const report = detectEgyptianDrift("ana mesh fahem el mawdoo3, khalas habibi, ya3ni eh?");
  assert(report.verdict === "caricature", `expected caricature, got ${report.verdict}`);
});

Deno.test("drift guard: a short greeting is not judged either way", () => {
  const report = detectEgyptianDrift("تمام يا فندم، أنا موجود.");
  assert(report.ok, "a greeting carries too few words to call drift");
  assert(report.arabicWords < 20, "the guard must report the word count it judged on");
});
