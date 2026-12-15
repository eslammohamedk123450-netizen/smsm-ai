import {
  applyEgyptianPersona,
  detectEgyptianDrift,
  egyptianDriftSentences,
  needsEgyptianRepair,
  acceptEgyptianRepair,
  normalizeEgyptianWording,
  egyptianLetterSlips,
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
  const layerAt = system.indexOf(EGYPTIAN_PERSONA_LAYER);
  assert(layerAt > system.indexOf("هوية ثابتة"), "the layer must come after the product prompt");
  const rest = system.slice(layerAt + EGYPTIAN_PERSONA_LAYER.length);
  assert(rest.trim() === "" || rest.trimStart().startsWith("[[suly-egyptian-examples:v1]]"), "after the layer comes nothing but examples");
});

Deno.test("persona layer: examples can be switched off and the layer still lands last", () => {
  const messages = [{ role: "system", content: "prompt" }, { role: "user", content: "ازيك" }];
  const out = applyEgyptianPersona(messages, { examples: false });
  const system = String(out[0].content);
  assert(system.endsWith(EGYPTIAN_PERSONA_LAYER), "with examples off the layer is the final text");
  assert(!system.includes("[[suly-egyptian-examples:v1]]"), "no examples block when it is switched off");
});

Deno.test("persona layer: examples are picked from the last user message, not pasted wholesale", () => {
  const messages = [
    { role: "system", content: "prompt" },
    { role: "user", content: "الـ build بيفشل على السيرفر وبيقولي module not found" },
  ];
  const system = String(applyEgyptianPersona(messages)[0].content);
  assert(system.includes("[[suly-egyptian-examples:v1]]"), "a matching question gets examples");
  assert(system.includes("npm install"), "the technical example must be the one retrieved");
  assert(!system.includes("عايز أطلب زيادة في المرتب"), "an unrelated bucket must not be injected");
});

Deno.test("sentence drift: a formal paragraph inside a warm answer is flagged", () => {
  const answer = "بص يا صاحبي، خلينا نتفق على حاجة. يجب عليك أن تراجع المستندات المطلوبة، حيث أن تقديمها في الموعد المحدد يضمن لك الحصول على الخدمة. وبعد كده قولي ظهرلك إيه.";
  const flagged = egyptianDriftSentences(answer);
  assert(flagged.length >= 1, "the formal sentence must be found");
  assert(flagged[0].sentence.includes("يجب"), "the flagged sentence is the formal one");
});

Deno.test("sentence drift: quoted official text is not a slide", () => {
  const answer = "الورقة مكتوب فيها «يُشترط حضور صاحب الشأن شخصيًا»، يعني لازم تروح بنفسك ومعاك البطاقة. خد معاك صورة كمان.";
  assert(egyptianDriftSentences(answer).length === 0, "text inside «» is allowed to be formal");
});

Deno.test("sentence drift: a short answer is not judged by the sentence pass", () => {
  assert(!needsEgyptianRepair("تمام، خد البطاقة وروح المكتب."), "a short Egyptian answer needs no repair");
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
  assert(EGYPTIAN_PERSONA_LAYER.includes("ما تعرّفيش بنفسك إلا لو سأل"), "the layer must forbid introducing herself unasked");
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

Deno.test("layer: a ready deliverable starts at its first character", () => {
  // The phrase list moved out of the prompt and into the laws' one sentence about shape: a deliverable
  // starts at its first letter. The behaviour is the same; the layer is 1.5k characters instead of 13k.
  assert(EGYPTIAN_PERSONA_LAYER.includes("الجاهز يبدأ بأول حرف فيه"), "the first-character rule must be stated");
});

Deno.test("layer: greetings are limited to the first message of a conversation", () => {
  assert(EGYPTIAN_PERSONA_LAYER.includes("التحية أول رسالة بس"), "the greeting is for the first message only");
});

Deno.test("layer: the machine word list and the Egyptian replacement are both present", () => {
  for (const word of ["إليك", "خذ", "بإمكانك", "أستأنف"]) {
    assert(EGYPTIAN_PERSONA_LAYER.includes(word), `"${word}" must be on the banned list`);
  }
  assert(EGYPTIAN_PERSONA_LAYER.includes("270 جنيه"), "the layer must show the Egyptian way to say an amount");
});

Deno.test("layer: headings are limited to technical or long explanations", () => {
  assert(EGYPTIAN_PERSONA_LAYER.includes("عنوان للشرح الطويل بس"), "the heading rule must be stated");
});

Deno.test("layer: no invented company or site names", () => {
  assert(EGYPTIAN_PERSONA_LAYER.includes("مفيش أسماء شركات أو مواقع من دماغك"), "the invented-name ban must be stated");
});

Deno.test("wording: the deterministic fixes rewrite only the closed list", () => {
  const input = "وصل لـ 270 جنيهًا، بينما بيتراوح بين 320 و350 جنيه. المسافة 3 كيلومترًا.";
  const out = normalizeEgyptianWording(input);
  assert(!out.includes("جنيهًا"), "a spoken amount loses its tanween");
  assert(!out.includes("بينما"), "the formal connector is replaced");
  assert(out.includes("270 جنيه"), "the number itself must not change");
  assert(out.includes("3 كيلومتر"), "other measures lose the tanween too");
  assert(normalizeEgyptianWording(out) === out, "running it twice changes nothing");
});

Deno.test("wording: a price sentence keeps a verb in it", () => {
  const out = normalizeEgyptianWording("وفي الأسواق، التراوح بين 320 و350 جنيه للكيلو.");
  assert(out.includes("بتتراوح بين"), "the verb gets its b- prefix back");
  assert(out.includes("320 و350"), "the range itself must not change");
});

Deno.test("wording: an Egyptian answer passes through untouched", () => {
  const answer = "بص، خلص الشغل الأول وبعدها نروح نشرب حاجة. الشغل مش هيطير.";
  assert(normalizeEgyptianWording(answer) === answer, "nothing to fix means nothing changes");
});

// Row 33 of the failure matrix: one repair, and only if the guard says it reads better. A repair
// that still drifted, came back empty, or lost half the answer leaves the original standing.
Deno.test("a repair is kept only when it passes the guard, and dropped when it does not", () => {
  const original = "البطاقة وصلت خلاص، وخد بالك إن الرصيد اللي فيها بيتجدد كل شهر لوحد ما تسأل.";
  const good = "البطاقة وصلت خلاص، وخد بالك إن الرصيد اللي فيها بيتجدد كل شهر لوحده من غير ما تسأل.";
  assert(acceptEgyptianRepair(good, original), "a repair that reads Egyptian is kept");

  // The formal paragraph the guard already knows how to flag: a repair that comes back like this
  // is worse than the answer it was meant to fix.
  const stillFormal = "بص يا صاحبي، خلينا نتفق على حاجة. يجب عليك أن تراجع المستندات المطلوبة، حيث أن تقديمها في الموعد المحدد يضمن لك الحصول على الخدمة. وبعد كده قولي ظهرلك إيه.";
  assert(!acceptEgyptianRepair(stillFormal, original), "a repair that still drifted is dropped");

  const half = "البطاقة وصلت.";
  assert(!acceptEgyptianRepair(half, original), "a repair that loses most of the answer is dropped");

  assert(!acceptEgyptianRepair("", original), "an empty repair is dropped");
  assert(!acceptEgyptianRepair("   ", original), "a blank repair is dropped");
});

Deno.test("persona: the address matches the person, and never flips mid-answer", () => {
  // He wrote «حبي» on 13 Dec and the answer came back «أنا معاكي» - feminine address to a man.
  assert(
    EGYPTIAN_PERSONA_LAYER.includes("الخطاب على جنسه، وما يتقلبش في نفس الرد"),
    "the layer must say the address follows the person and never flips mid-answer",
  );
});

Deno.test("13 Dec 18:45: knowing him is warmth, not a file read", () => {
  // He asked «تعرفيني» and read back his triple name, his company and a gift for his mother.
  assert(
    EGYPTIAN_PERSONA_LAYER.includes("الدفا إنك فاكراه"),
    "the positive half: warmth is remembering, not adjectives",
  );
  assert(
    EGYPTIAN_PERSONA_LAYER.includes("ما تقريش له ملفه"),
    "the negative half: never read his file back at him",
  );
  assert(
    EGYPTIAN_PERSONA_LAYER.includes("كلام ما قالهوش"),
    "his stored facts are never put in his mouth as proof that she remembers him",
  );
  assert(
    !EGYPTIAN_PERSONA_LAYER.includes("كنت بتدور على حاجة لوالدتك"),
    "the example must not teach the very sentence the rule forbids",
  );
  assert(
    EGYPTIAN_PERSONA_LAYER.includes("استخدمي اللي فاكرة منه في مكانه"),
    "the law says to use what she remembers when it fits",
  );
});

Deno.test("13 Dec 18:46: a slip is fixed silently, never out loud", () => {
  assert(
    EGYPTIAN_PERSONA_LAYER.includes("الغلط يتصلح في صمت"),
    "the layer must say a slip is fixed silently, never out loud",
  );
});

Deno.test("13 Dec 18:46: the company is سولي in her mouth", () => {
  assert(
    EGYPTIAN_PERSONA_LAYER.includes("سولي"),
    "the layer must give the Arabic name of the company",
  );
  assert(
    EGYPTIAN_PERSONA_LAYER.includes("اسم الشركة في بقك"),
    "the layer must say the company is سولي in her mouth",
  );
});
Deno.test("persona: it answers the feeling first, keeps one idea per sentence, and is not staff", () => {
  // 13 Dec 18:12: he wrote «يا حبي وحشتيني» and read back «وإنت كمان يا Admin، منوّر الكلام 😊 إيه أخبارك؟».
  assert(
    EGYPTIAN_PERSONA_LAYER.includes("أول سطر هو الإجابة أو الإحساس"),
    "the layer must say a warm message is answered with the feeling, not a greeting",
  );
  assert(
    EGYPTIAN_PERSONA_LAYER.includes("مفيش تكرار"),
    "the layer must forbid repeating a phrase inside one answer",
  );
  for (const word of ["أدمن", "مستخدم"]) {
    assert(
      EGYPTIAN_PERSONA_LAYER.includes(word),
      `the layer must name the staff words she may not use (missing ${word})`,
    );
  }
  assert(
    EGYPTIAN_PERSONA_LAYER.includes("مش نداء"),
    "the account name is information, not a form of address",
  );
});

Deno.test("persona layer: the goodnight idiom is تصبح, and the ص/س slip is fixed without touching a real تسبح", () => {
  // The slip he caught himself: «تمام، تسبح على خير.» No Egyptian writes that, and a spell-checker
  // cannot see it because تسبح is a real word.
  // The prompt line moved out with the other 60 bullets; the guard that fixes the slip is a function
  // and still holds, which is what the rest of this test proves.
  assert(normalizeEgyptianWording("تمام، تسبح على خير.") === "تمام، تصبح على خير.", "the guard must fix the slip");
  assert(egyptianLetterSlips("تمام، تسبح على خير").length === 1, "the slip must be reported by name");
  assert(normalizeEgyptianWording("بيسبح في البحر") === "بيسبح في البحر", "a real تسبح must not be rewritten");
  assert(normalizeEgyptianWording("تسبح لله") === "تسبح لله", "a real تسبح must not be rewritten");
  assert(egyptianLetterSlips("وإنت من أهله").length === 0, "a clean reply reports nothing");
});
