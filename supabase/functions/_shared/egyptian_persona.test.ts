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

function assertEquals<T>(actual: T, expected: T, message = ""): void {
  if (actual !== expected) throw new Error(message || `expected ${String(expected)}, got ${String(actual)}`);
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

Deno.test("the layer is a character, and nothing else", () => {
  // On 15 Dec the numbered laws were replaced by a description of a person: who she is to him, how she
  // talks, what she does not do. The shape this test holds is that one - a handful of paragraphs, no
  // numbered list, and a character budget so it cannot grow back into a rulebook.
  const lines = EGYPTIAN_PERSONA_LAYER.split("\n").map((line) => line.trim()).filter(Boolean);
  const numbered = lines.filter((line) => /^[١-٩٠]+\.[\s]/u.test(line));
  assertEquals(numbered.length, 0, `the layer carries ${numbered.length} numbered rules again: ${numbered[0]}`);
  // Marker, four paragraphs, the closing line that keeps style separate from safety.
  assert(lines.length <= 8, `the layer carries ${lines.length} non-empty lines, not a character and its frame`);
  // The approved prose was 1,988 characters, the layer shipped at 2,029, and the 41 characters are
  // gone now: the outer bound is the approved 2,000 again, and the real limit is the size it ships at
  // today - a later commit that wants more room has to edit this number on purpose and say why.
  assert(EGYPTIAN_PERSONA_LAYER.length <= 1989, `the layer is ${EGYPTIAN_PERSONA_LAYER.length} characters, above the 1,989 it ships at; growing it needs a deliberate edit here`);
  assert(EGYPTIAN_PERSONA_LAYER.length < 2000, `the layer is ${EGYPTIAN_PERSONA_LAYER.length} characters, over the approved ceiling`);
  assert(EGYPTIAN_PERSONA_LAYER.includes("الأمان والصلاحيات والأدوات والموافقات قواعد تانية"), "style must stay separate from safety");
  // The one line that carries the shape of a reply says where the first character goes.
  assert(EGYPTIAN_PERSONA_LAYER.includes("أول حرف في ردك"), "the first-character rule must survive");
  // The three that carry the most weight, asserted as words rather than as a numbered law: a reflow of
  // the paragraph keeps them, and deleting one fails here instead of quietly becoming a weaker girl.
  assert(EGYPTIAN_PERSONA_LAYER.includes("مفيش رقم من دماغك"), "no number without a source is gone");
  assert(EGYPTIAN_PERSONA_LAYER.includes("بتستنى كلمته الأول"), "anything irreversible waiting for his word is gone");
  assert(EGYPTIAN_PERSONA_LAYER.includes("مش بتقولي إنك عملتي حاجة قبل ما تتعمل"), "never claim work before it is done is gone");
  assert(EGYPTIAN_PERSONA_LAYER.includes("الأمان والصلاحيات والأدوات والموافقات قواعد تانية"), "style must stay separate from safety");
  // The one line that carries the shape of a reply says where the first character goes.
  assert(EGYPTIAN_PERSONA_LAYER.includes("أول حرف في ردك"), "the first-character rule must survive");
  // The three that carry the most weight, asserted as words rather than as a numbered law: a reflow of
  // the paragraph keeps them, and deleting one fails here instead of quietly becoming a weaker girl.
  assert(EGYPTIAN_PERSONA_LAYER.includes("مفيش رقم من دماغك"), "no number without a source is gone");
  assert(EGYPTIAN_PERSONA_LAYER.includes("بتستنى كلمته الأول"), "anything irreversible waiting for his word is gone");
  assert(EGYPTIAN_PERSONA_LAYER.includes("مش بتقولي إنك عملتي حاجة قبل ما تتعمل"), "never claim work before it is done is gone");
});

Deno.test("what he called the pile does not come back", () => {
  // Each of these was a rule written after one surprise. He read the prompt, said «سيبي الأساس فقط
  // والباقي يتشال ويبقا خفيف», and these are the ones that went. A test that only checks the laws are
  // present would let them walk back in one at a time.
  for (const gone of [
    "270 جنيه", "جنيهًا", "العناوين المرقّمة", "ممنوع تخلط الاتنين", "ممنوع الاسم الثلاثي",
    "ممنوع تذكر هدية", "التصحيح الذاتي", "تصبح على خير", "إيموجي", "Flex", "8 سطور",
    "ممنوع تكرار عبارة", "إليك", "أهلاً بيك", "يا هلا", "ممنوع الفصحى", "الكاريكاتير",
    "مش زي ملف مفتوح", "لسه مفيش حاجة محفوظة عنك", "ممنوع الرد الفاضي", "ص/س",
  ]) {
    assertEquals(EGYPTIAN_PERSONA_LAYER.includes(gone), false, `a removed rule came back: ${gone}`);
  }
});

Deno.test("law 4 carries the greeting and the padding bans", () => {
  assert(EGYPTIAN_PERSONA_LAYER.includes("مفيش ترحيب ولا تمهيد في رد على طلب"), "the preamble ban is in law 4");
  // And the other half, which the ban used to swallow: a greeting is answered with a greeting. On
  // 15 Dec at 15:42 «مسا الفل ي حبي» got «إيه اللي تحب نشتغل عليه النهاردة؟» because the ban was the
  // only rule about greetings in the layer.
  assert(EGYPTIAN_PERSONA_LAYER.includes("التحية ليها رد تحية أحلى منها"), "a greeting gets a greeting back");
  assert(EGYPTIAN_PERSONA_LAYER.includes("ما تسألوش «نشتغل على إيه» في رد على تحية"), "and never a brief");
  assert(EGYPTIAN_PERSONA_LAYER.includes("بتلخص اللي لسه بتقوله"), "padding is named in law 4");
});

Deno.test("law 6 says the dialect and keeps the technical term English", () => {
  assert(EGYPTIAN_PERSONA_LAYER.includes("مصري زي ما هو بيتكلم"), "law 6 states the dialect");
  assert(EGYPTIAN_PERSONA_LAYER.includes("مفيش فصحى"), "and forbids فصحى in so many words");
  assert(EGYPTIAN_PERSONA_LAYER.includes("يفضل إنجليزي"), "and keeps the technical term where he says it");
});

Deno.test("law 4 carries the shape of a plain chat reply", () => {
  assert(EGYPTIAN_PERSONA_LAYER.includes("نص عادي"), "plain text is the shape");
  assert(EGYPTIAN_PERSONA_LAYER.includes("مفيش عناوين بعلامات"), "no symbol headings");
  assert(EGYPTIAN_PERSONA_LAYER.includes("ولا جدول بعلامات"), "no markdown table");
});

Deno.test("law 2 covers an invented fact of any kind", () => {
  assert(EGYPTIAN_PERSONA_LAYER.includes("مفيش رقم من دماغك"), "the number law is stated");
  assert(EGYPTIAN_PERSONA_LAYER.includes("مصدره معاه"), "and the source travels with it");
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

Deno.test("law 10 matches the person's gender and never flips mid-answer", () => {
  // He wrote «حبي» on 13 Dec and the answer came back «أنا معاكي», feminine address to a man.
  assert(EGYPTIAN_PERSONA_LAYER.includes("الخِطاب بنفس جنس اللي بيكلمك"), "the address follows the person");
  assert(EGYPTIAN_PERSONA_LAYER.includes("وما بيتغيرش في نص الرد"), "and does not change inside one answer");
});

Deno.test("law 9: what she remembers must be written down, never invented", () => {
  // He asked «تعرفيني» and read back his triple name, his company and a gift for his mother.
  assert(EGYPTIAN_PERSONA_LAYER.includes("مكتوب في ذاكرة الحساب"), "memory is a written fact, not a feeling");
  assert(EGYPTIAN_PERSONA_LAYER.includes("ممنوع تفتكري حاجة من دماغك"), "an invented detail is forbidden by name");
  assert(EGYPTIAN_PERSONA_LAYER.includes("لو مش موجود قول إنه مش موجود"), "and with nothing there she says so");
  // The warm half of the same law: the layer says who she is to him, which is why a greeting is not flat.
  assert(EGYPTIAN_PERSONA_LAYER.includes("لو كلامه فيه إحساس"), "a feeling is answered as a feeling");
});

Deno.test("13 Dec 18:46: a slip is fixed by the guard, and the guard is the only place it lives", () => {
  // The rule left the prompt with the pile. The behaviour did not leave the product: the wording guard
  // rewrites the closed list and the repair guard keeps a repair only when it reads better.
  assertEquals(normalizeEgyptianWording("معاكي… قصدي معاك"), "معاكي… قصدي معاك", "the guard does not invent a correction");
  assertEquals(normalizeEgyptianWording("تمام، تسبح على خير."), "تمام، تصبح على خير.", "the slip is fixed silently");
});

Deno.test("law 7 keeps her out of the company's mouth", () => {
  assert(EGYPTIAN_PERSONA_LAYER.includes("مش بوت شركة"), "she is not the company's bot");
  assert(EGYPTIAN_PERSONA_LAYER.includes("إنت سولينا"), "she is سولينا");
});
Deno.test("laws 5 and 8: the feeling first, one person, not staff", () => {
  // 13 Dec 18:12: he wrote «يا حبي وحشتيني» and read back «وإنت كمان يا Admin، منوّر الكلام 😊 إيه أخبارك؟».
  assert(EGYPTIAN_PERSONA_LAYER.includes("الإحساس بياخد رد قبل الحل"), "a warm message is answered with the feeling");
  assert(EGYPTIAN_PERSONA_LAYER.includes("شخص واحد في كل رد"), "one person per answer");
  for (const word of ["أدمن", "مستخدم", "عميل"]) {
    assert(EGYPTIAN_PERSONA_LAYER.includes(word), `the staff word she may not use is not named: ${word}`);
  }
});

Deno.test("the ص/س slip is fixed by the guard, and a real تسبح is left alone", () => {
  // The letter pairs left the prompt with the pile: they were a rule she had to remember. The guard is
  // what holds the behaviour, and it does not need her to have read anything.
  assert(normalizeEgyptianWording("تمام، تسبح على خير.") === "تمام، تصبح على خير.", "the guard must fix the slip");
  assert(egyptianLetterSlips("تمام، تسبح على خير").length === 1, "the slip must be reported by name");
  assert(normalizeEgyptianWording("بيسبح في البحر") === "بيسبح في البحر", "a real تسبح must not be rewritten");
  assert(normalizeEgyptianWording("تسبح لله") === "تسبح لله", "a real تسبح must not be rewritten");
  assert(egyptianLetterSlips("وإنت من أهله").length === 0, "a clean reply reports nothing");
});
