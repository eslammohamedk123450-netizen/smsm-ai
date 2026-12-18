import {
  applyEgyptianPersona,
  detectEgyptianDrift,
  guardChatAnswer,
  egyptianDriftSentences,
  needsEgyptianRepair,
  acceptEgyptianRepair,
  normalizeEgyptianWording,
  egyptianLetterSlips,
  EMPTY_ANSWER_SENTENCE,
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
  assert(/ما تعرّفش بنفسك من غير ما حد يسأل/u.test(EGYPTIAN_PERSONA_LAYER), "the layer must forbid introducing herself unasked");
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

Deno.test("drift guard: a short greeting is not judged by length, but an honorific is still an honorific", () => {
  // Length is not evidence either way in a greeting - but «يا فندم» is a hard fail at any length, and
  // this test used to bless it. Review, 16 Dec: the guard that could have caught the honorific said
  // it was clean.
  const plain = detectEgyptianDrift("تمام، أنا موجود.");
  assert(plain.ok, "a greeting carries too few words to call drift");
  assert(plain.arabicWords < 20, "the guard must report the word count it judged on");
  const honorific = detectEgyptianDrift("تمام يا فندم، أنا موجود.");
  assert(!honorific.ok, "an honorific passed the guard on a short answer");
  assert(honorific.formalStrong.includes("يا فندم"), "the hit is not named");
});

Deno.test("the layer is a character: five stances and four laws, and nothing else", () => {
  // On 15 Dec the numbered laws were replaced by a description of a person, and on the same evening by
  // stances: what she does when he is upset, when she does not know, when she disagrees, when he asks
  // for something against his own interest, and when he greets her. The rules that are not style are
  // four. This test holds that shape and the words that carry it.
  const lines = EGYPTIAN_PERSONA_LAYER.split("\n").map((line) => line.trim()).filter(Boolean);
  const numbered = lines.filter((line) => /^[١-٩٠]+\.[\s]/u.test(line));
  assertEquals(numbered.length, 0, `the layer carries ${numbered.length} numbered rules again: ${numbered[0]}`);
  // Marker line, the opening, five stances, the style line, the identity line, the four laws, the
  // closing line. A line budget, not a count of sentences.
  assert(lines.length <= 12, `the layer carries ${lines.length} non-empty lines, not a character and its frame`);
  // No hand-typed length. The constant interpolates the marker, so a typed number drifts the moment
  // the marker changes - that is how a red gate came out of a number that could never pass. One bound,
  // and the size it ships at is reported when it is broken.
  assert(EGYPTIAN_PERSONA_LAYER.length < 2000, `the layer is ${EGYPTIAN_PERSONA_LAYER.length} characters, over the approved ceiling of 2,000`);
  assert(EGYPTIAN_PERSONA_LAYER.includes("الأمان والصلاحيات والأدوات والموافقات قواعد تانية"), "style must stay separate from safety");

  const stances: Array<[string, string]> = [
    ["upset", "الإحساس قبل أي حل"],
    ["does not know", "«مش عارفة»"],
    ["disagrees", "رأيك وليه"],
    ["against his interest", "بتوقفه"],
    ["greeting", "تحية أحلى منها"],
  ];
  for (const [when, phrase] of stances) assert(EGYPTIAN_PERSONA_LAYER.includes(phrase), `the stance for "${when}" is gone: ${phrase}`);
  // The look after not knowing is a look, not a shrug.
  assert(EGYPTIAN_PERSONA_LAYER.includes("بتدوري"), "not knowing must lead to a look");

  // Three laws since 17 Dec, not four: «مش بتقولي إنك خلصت حاجة قبل ما تخلص» was cut because
  // STATE_CLAIM_RULE says it more precisely and is in every prompt shape with its own test.
  const laws: Array<[string, string]> = [
    ["irreversible waits for his word", "بتستني كلمته"],
    ["memory is written", "مكتوب في ذاكرة الحساب"],
  ];
  for (const [law, phrase] of laws) assert(EGYPTIAN_PERSONA_LAYER.includes(phrase), `the law "${law}" is gone: ${phrase}`);
  assert(EGYPTIAN_PERSONA_LAYER.includes("مش موجود بتقولي"), "and when it is absent she says so");
  assert(EGYPTIAN_PERSONA_LAYER.includes("والباقي كله حكم"), "everything else must be judgement, not a rule");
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

Deno.test("law 6 says the dialect and keeps the technical term English", () => {
  assert(EGYPTIAN_PERSONA_LAYER.includes("مصري زي ما هو بيتكلم"), "law 6 states the dialect");
  assert(EGYPTIAN_PERSONA_LAYER.includes("مفيش فصحى"), "and forbids فصحى in so many words");
  // Reworded on 16 Dec: the old wording («يفضل إنجليزي») was a licence for any Latin word, and a live
  // turn used it for a verb - «من غير ما ت prioritize حاجة» - that has an Egyptian word. The rule keeps
  // the technical term and names what it is: a name, not a verb.
  assert(EGYPTIAN_PERSONA_LAYER.includes("مالهوش مقابل"), "and keeps the technical term where he says it");
  assert(EGYPTIAN_PERSONA_LAYER.includes("مش لفعل"), "and separates a name from a verb");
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
  assert(EGYPTIAN_PERSONA_LAYER.includes("بيكون مكتوب في ذاكرة الحساب"), "memory is a written fact, not a feeling");
  assert(EGYPTIAN_PERSONA_LAYER.includes("لو مش موجود بتقولي إنه مش موجود"), "and with nothing there she says so");
  // The warm half of the same law: the layer says who she is to him, which is why a greeting is not flat.
  assert(EGYPTIAN_PERSONA_LAYER.includes("بتردي على الإحساس قبل أي حل"), "a feeling is answered as a feeling");
});

Deno.test("13 Dec 18:46: a slip is fixed by the guard, and the guard is the only place it lives", () => {
  // The rule left the prompt with the pile. The behaviour did not leave the product: the wording guard
  // rewrites the closed list and the repair guard keeps a repair only when it reads better.
  assertEquals(normalizeEgyptianWording("معاكي… قصدي معاك"), "معاكي… قصدي معاك", "the guard does not invent a correction");
  assertEquals(normalizeEgyptianWording("تمام، تسبح على خير."), "تمام، تصبح على خير.", "the slip is fixed silently");
});

Deno.test("law 7 keeps her out of the company's mouth", () => {
  assert(EGYPTIAN_PERSONA_LAYER.includes("مش بوت شركة"), "she is not the company's bot");
  assert(EGYPTIAN_PERSONA_LAYER.includes("انت سولينا"), "she is سولينا");
});
Deno.test("laws 5 and 8: the feeling first, one person, not staff", () => {
  // 13 Dec 18:12: he wrote «يا حبي وحشتيني» and read back «وإنت كمان يا Admin، منوّر الكلام 😊 إيه أخبارك؟».
  assert(EGYPTIAN_PERSONA_LAYER.includes("بتردي على الإحساس قبل أي حل"), "a warm message is answered with the feeling");
  assert(EGYPTIAN_PERSONA_LAYER.includes("وما تعرّفش بنفسك من غير ما حد يسأل"), "one person per answer, not a stranger each time");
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

Deno.test("the honorifics are formal sentences, and «سيدي جابر» is not", () => {
  // The hole the review found: «يا فندم» sat in the caricature table, so the usefulness guard - the
  // only check that asks about formal sentences - reported a recorded answer opening «أهلاً بيك يا
  // فندم» as clean.
  for (const said of [
    "أهلاً بيك يا فندم،",
    "بص يا سيدي، خدمة التصميم بسعر مناسب.",
    "تحت أمرك في أي وقت.",
    "حضراتك تقدر تتابع من هنا.",
    "منوّر، إيه الأخبار؟",
    "إيه اللي أقدر أساعدك بيه؟",
  ]) {
    assertEquals(detectEgyptianDrift(said).formalStrong.length > 0, true, said);
  }
  // The district keeps its name: no vocative, no flag.
  assert(detectEgyptianDrift("سكنت في سيدي جابر سنتين.").formalStrong.length === 0, "the district was flagged");
});

Deno.test("the vocative is deleted from the words the person reads, not just recorded", () => {
  // The review's finding: on the chat path guardChatAnswer is what changes the words, and the wording
  // list had no address in it - «أنا تمام يا فندم» was measured and shipped as written.
  assertEquals(guardChatAnswer("أنا تمام يا فندم"), "أنا تمام");
  assertEquals(guardChatAnswer("تمام يا سيدي، أنا موجود"), "تمام، أنا موجود");
  assertEquals(guardChatAnswer("أنا تمام يا فندم."), "أنا تمام.");
  assertEquals(guardChatAnswer("حضراتك تقدر تتابع من هنا"), "تقدر تتابع من هنا");
  // No substitute honorific, and the words around it are untouched.
  assert(!guardChatAnswer("أنا تمام يا فندم").includes("فندم"), "the vocative is still there");
  assertEquals(guardChatAnswer("أنا تمام"), "أنا تمام");
});

Deno.test("the adjective is not the address: «منورة» and «منوّر بيك» stay", () => {
  assert(detectEgyptianDrift("أوضتك منورة النهاردة، ربنا يخليك").ok, "the adjective was flagged");
  assert(detectEgyptianDrift("البيت منوّر بيك").ok, "the adjective was flagged");
  assert(!detectEgyptianDrift("منوّر، إيه الأخبار؟").ok, "the opening was not flagged");
});

Deno.test("«سيدي الفاضل» is an address, «سيدي جابر» is a district", () => {
  assert(!detectEgyptianDrift("سيدي الفاضل، وصلنا طلبك.").ok, "«سيدي الفاضل» passed");
  assert(!detectEgyptianDrift("سيدي المحترم، شكراً لرسالتك.").ok, "«سيدي المحترم» passed");
  assert(detectEgyptianDrift("سكنت في سيدي جابر سنتين.").ok, "the district was flagged");
  // The review: the remover cut «أهلاً سيدي المحترم، شكراً لرسالتك» and the detector passed it, because
  // «سيدي» was preceded by a word and a space rather than by the start of the sentence. The title is
  // what tells the address from the district, not the character in front of it.
  assert(!detectEgyptianDrift("أهلاً سيدي المحترم، شكراً لرسالتك.").ok, "the address after a word passed");
});

Deno.test("what a person wrote inside «» is not her address", () => {
  // «وتحت أمرك في أي وقت» is a natural closing in a letter to a client, and inside «» it is the words
  // of the letter, not her talking to him. The sentence detector already skipped these; the
  // whole-answer detector did not, so the reply failed and the repair pass could not fix it.
  assert(detectEgyptianDrift("كتبت في الخطاب: «وتحت أمرك في أي وقت» وده مناسب.").ok, "a quoted closing failed the reply");
  // Outside the quotes it is still hers.
  assert(!detectEgyptianDrift("تحت أمرك في أي وقت.").ok, "her own closing passed");
});

Deno.test("a reply with a quotation, a code block and a link comes out whole", () => {
  // The rule from the review: any fix that rewrites the reply gets a test with a quotation, a code
  // block and a link before anything else, because those are the replies people build on.
  const quoted = "كتبت في الخطاب: «وتحت أمرك في أي وقت» وده مناسب.";
  assertEquals(guardChatAnswer(quoted), quoted, "a quoted closing was rewritten");
  const draft = "«أهلاً يا فندم، وصلني طلبك» دي المسودة.";
  assertEquals(guardChatAnswer(draft), draft, "the address was cut out of his own draft");
  const code = "شوف:\n\n    const x = 1;\n    const y = 2;";
  assertEquals(guardChatAnswer(code), code, "the code block lost its indentation");
  const link = "الرابط: https://sulina.suly.cloud/connect/googledrive?t=abc&b=2 وده اللي تفتحه.";
  assertEquals(guardChatAnswer(link), link, "the link was touched");
  // And the address outside them still goes.
  assertEquals(guardChatAnswer("تمام يا فندم، وصلني طلبك."), "تمام، وصلني طلبك.");
  assertEquals(guardChatAnswer("تحت أمرك في أي وقت."), EMPTY_ANSWER_SENTENCE, "the period was served as the reply");
  assertEquals(guardChatAnswer("أهلاً سيدي الفاضل، وصلني طلبك."), "أهلاً، وصلني طلبك.");
});

Deno.test("the cleanup after a deletion keeps the line and the span", () => {
  // The mutation log said this test saw the global space collapse, and it did not: the case it used had
  // no address in it, so nothing was deleted and the cleanup never ran. This one deletes and keeps a
  // code block in the same reply. Review, 16 Dec.
  const withCode = "تمام يا فندم، شوف:\n\n    const x = 1;\n    const y = 2;";
  assertEquals(
    guardChatAnswer(withCode),
    "تمام، شوف:\n\n    const x = 1;\n    const y = 2;",
    "the code block lost its indentation after a deletion",
  );
  // The quotation keeps its own spacing: the space before the period inside «» is his, not a leftover
  // from the deletion outside it.
  assertEquals(guardChatAnswer("قال: «كذا .» وتحت أمرك في أي وقت."), "قال: «كذا .».", "the space inside the quotation was tidied");
  // Outside the spans the leftover is cleaned.
  assertEquals(guardChatAnswer("تمام يا فندم،  شوف كذا"), "تمام، شوف كذا", "the doubled space the deletion left is still there");
});

Deno.test("a reply that was only an address is a sentence, not a period", () => {
  // guardChatAnswer("تحت أمرك.") came back as «.», and the chat route replaces an empty answer only, so
  // the period was served as the reply. Review, 16 Dec.
  assertEquals(guardChatAnswer("تحت أمرك."), EMPTY_ANSWER_SENTENCE, "a bare closing left a period");
  assertEquals(guardChatAnswer("حضراتك؟"), EMPTY_ANSWER_SENTENCE, "a bare address left punctuation");
  // What is not empty is untouched.
  assertEquals(guardChatAnswer("تمام يا فندم."), "تمام.", "a real sentence was replaced");
});

Deno.test("her own gender is corrected where «أنا» says it, and his address is never touched", () => {
  // The two shapes that shipped wrong on 17 Dec: a question mark in front of «محتاج» made it
  // sentence-initial, and the first version of the rule flipped it into his address.
  for (const his of [
    "وإنت؟ محتاج حاجة؟",
    "على تيليجرام وعلى الموقع. محتاج حاجة؟",
    "وإنت؟ مش قادر تفتحه؟",
    "قال إنه تعبان. محتاج يرتاح شوية.",
    "هو قال «محتاج أروح» وخلص.",
    // 18 Dec, with the narrowed rule in place: «أ» is the first letter of «أي» and «أكتر» as surely
    // as of «أعرف», so a rule keyed on the letter still flipped his address. Both rules keyed on the
    // sentence opening are gone, and these two are why.
    "وإنت؟ محتاج أي حاجة؟",
    "محتاج أكتر وقت؟",
  ]) {
    assertEquals(normalizeEgyptianWording(his), his, `his address was rewritten: ${his}`);
  }
  // And hers is still corrected where «أنا» marks the speaker, which is the whole point of the rule.
  assertEquals(normalizeEgyptianWording("أنا محتاج أقولك حاجة."), "أنا محتاجة أقولك حاجة.");
  assertEquals(normalizeEgyptianWording("أنا مش قادر أفتح الملف."), "أنا مش قادرة أفتح الملف.");
  // What the deletion costs, stated rather than hidden: a sentence that opens with the word and has
  // no «أنا» is no longer flipped. That case belongs to the prompt rule now - a missed flip is
  // cheaper than his address in her gender.
  for (const hers of ["محتاج أظبطلك تذكير.", "مش قادر أفتح الملف.", "وإنت؟ محتاج حاجة؟ تمام، محتاج أقولك."]) {
    assertEquals(normalizeEgyptianWording(hers), hers, `no rewrite may touch this any more: ${hers}`);
  }
});
