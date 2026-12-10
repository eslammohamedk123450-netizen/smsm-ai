import {
  applyEgyptianPersona,
  detectEgyptianDrift,
  egyptianDriftSentences,
  needsEgyptianRepair,
  normalizeEgyptianWording,
  foreignScriptsIn,
  stripSelfIntroduction,
  stripServicePhrases,
  tidyAssistantVoice,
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

Deno.test("layer: a ready deliverable starts at its first character", () => {
  for (const banned of ["خد البوست ده", "مبروك", "نورت", "خد الصيغة دي"]) {
    assert(EGYPTIAN_PERSONA_LAYER.includes(banned), `the layer must name "${banned}" as a banned opener`);
  }
  assert(EGYPTIAN_PERSONA_LAYER.includes("أول حرف في ردك"), "the first-character rule must be stated");
});

Deno.test("layer: greetings are limited to the first message of a conversation", () => {
  assert(EGYPTIAN_PERSONA_LAYER.includes("أهلاً بيك"), "the greeting ban must name the phrase the model used");
  assert(EGYPTIAN_PERSONA_LAYER.includes("يا هلا"), "the Gulf greeting must be named too");
});

Deno.test("layer: the machine word list and the Egyptian replacement are both present", () => {
  for (const word of ["إليك", "خذ", "بإمكانك", "أستأنف", "جنيهًا"]) {
    assert(EGYPTIAN_PERSONA_LAYER.includes(word), `"${word}" must be on the banned list`);
  }
  assert(EGYPTIAN_PERSONA_LAYER.includes("270 جنيه"), "the layer must show the Egyptian way to say an amount");
});

Deno.test("layer: headings are limited to technical or long explanations", () => {
  assert(EGYPTIAN_PERSONA_LAYER.includes("العناوين المرقّمة"), "the heading rule must be stated");
  assert(EGYPTIAN_PERSONA_LAYER.includes("بدون عناوين"), "the everyday-question case must be stated");
});

Deno.test("layer: no invented company or site names", () => {
  assert(EGYPTIAN_PERSONA_LAYER.includes("ما تخترعش أسماء"), "the invented-name ban must be stated");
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

Deno.test("script: a Chinese word inside an Arabic sentence fails the verdict", () => {
  const leaked = "القهوة الصبح في مصر مش بس مشروب، دي أول حاجة تلمس عقل الصبح وتفتح网关 للناس.";
  const report = detectEgyptianDrift(leaked);
  assert(!report.ok, "the answer must not pass");
  assert(report.verdict === "script", `verdict was ${report.verdict}`);
  assert(report.foreignScripts.includes("Han"), `scripts were ${report.foreignScripts.join(", ")}`);
  assert(needsEgyptianRepair(leaked), "the repair pass must be asked for, short answer or not");
});

Deno.test("script: Cyrillic, kana and Hangul are named too", () => {
  const cases: Array<[string, string]> = [
    ["شغالين مع команда على المشروع", "Cyrillic"],
    ["الملف ده ファイル مش موجود", "kana"],
    ["الاسم مكتوب 한글 ومش مفهوم", "Hangul"],
  ];
  for (const [text, script] of cases) {
    const report = detectEgyptianDrift(text);
    assert(report.verdict === "script", `${script} was not caught: ${report.verdict}`);
    assert(report.foreignScripts.includes(script), `${script} not named: ${report.foreignScripts.join(", ")}`);
  }
});

Deno.test("script: the mix this user actually writes still passes", () => {
  const mixed = [
    "بص، الـ deploy على staging محتاج `npm run build` الأول، وبعدها ابعت الـ PR على https://github.com/eslam/smsm-ai 😅",
    "الأسعار: 270 جنيه و ٣٢٠ جنيه، والفرق ٥٠ جنيه تقريباً. كلمني على 01012345678.",
    "المدير قال لي: «الاجتماع اتأجل»، وأنا رديت عليه في Slack على طول.",
    "الـ API بيرجع JSON فيه user_id و created_at، والـ webhook بيتبعت بعد كده.",
    "café و naïve كلمات فيها علامات لاتينية، وعادي تكتبها.",
    "المعادلة فيها σ و α، والفرق Δ بينهم بسيط.",
  ];
  for (const text of mixed) {
    const report = detectEgyptianDrift(text);
    assert(report.foreignScripts.length === 0, `false positive on ${report.foreignScripts.join(", ")}: ${text}`);
    assert(report.verdict !== "script", `false positive: ${text}`);
  }
});

Deno.test("script: punctuation from another script is a leak as well", () => {
  assert(foreignScriptsIn("الكلام ده مظبوط。").includes("CJK punctuation"), "the ideographic full stop is not Arabic punctuation");
  assert(foreignScriptsIn("تمام… ماشي").length === 0, "the ellipsis is ordinary punctuation");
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

Deno.test("short message: the self-introduction the model adds anyway is removed", () => {
  const reply = "أنا سولينا، مساعدك. رسالتك وصلت ناقصة كده — «بت» لوحدها مش واضحة. تقصد إيه بالظبط؟ بوت، أو بنت، أو كنت بتكتب حاجة وقطعت؟";
  const stripped = stripSelfIntroduction(reply, "بت");
  assert(!stripped.startsWith("أنا سولينا"), "the opening must go");
  assert(stripped.startsWith("رسالتك"), "the rest of the answer must stay");
});

Deno.test("short message: a self-introduction halfway through an answer goes too", () => {
  const reply = "لأ، مش إنسان حقيقي. أنا سولينا، مساعدك ومساعد Suly Technologies، ودايماً معاك.";
  const stripped = stripSelfIntroduction(reply, "انت إنسان حقيقي؟");
  assert(!stripped.includes("أنا سولينا"), "the mid-answer introduction must go");
  assert(stripped.startsWith("لأ، مش إنسان حقيقي"), "the honest answer must stay");
  assert(stripped.includes("ودايماً معاك"), "the rest must stay");
});

Deno.test("short message: an identity question keeps the introduction", () => {
  const reply = "أنا سولينا، مساعدك. بكتب وأبرمج وبساعدك في اللي تحتاجه.";
  assert(stripSelfIntroduction(reply, "مين انت؟") === reply, "who are you must keep the name");
  assert(stripSelfIntroduction(reply, "اسمك إيه") === reply, "what is your name must keep the name");
});

Deno.test("short message: an answer that is only an introduction is left alone", () => {
  const reply = "أنا سولينا، مساعدك.";
  assert(stripSelfIntroduction(reply, "بت") === reply, "never trade the whole answer for a cleaner opening");
});

Deno.test("short message: the layer carries the one-question rule", () => {
  assert(EGYPTIAN_PERSONA_LAYER.includes("رسالة قصيرة أو مش واضحة"), "the section is missing");
  assert(EGYPTIAN_PERSONA_LAYER.includes("ممنوع تعدّد الاحتمالات"), "the no-list rule is missing");
  assert(EGYPTIAN_PERSONA_LAYER.includes("مش ناقصة") || EGYPTIAN_PERSONA_LAYER.includes("«ناقصة»"), "the never-call-it-incomplete rule is missing");
  assert(EGYPTIAN_PERSONA_LAYER.includes("اقرأ الغموض بالمصري"), "the read-it-as-Egyptian-first rule is missing");
});

Deno.test("voice: service phrases are removed from both ends", () => {
  const reply = "تحت أمرك. الرسالة جاهزة: «عايز آخد أجازة يوم الخميس». لو محتاج أي حاجة تانية أنا هنا.";
  const cleaned = stripServicePhrases(reply);
  assert(!cleaned.includes("تحت أمرك"), "the opening service phrase must go");
  assert(!cleaned.includes("لو محتاج أي حاجة تانية"), "the closing service phrase must go");
  assert(cleaned.includes("الرسالة جاهزة"), "the answer itself must stay");
});

Deno.test("voice: an answer that is only a service phrase is left alone", () => {
  const reply = "تحت أمرك.";
  assert(stripServicePhrases(reply) === reply, "never trade the whole answer for a cleaner voice");
});

Deno.test("voice: the tidy pass removes the introduction and the service phrases together", () => {
  const reply = "أنا سولينا، مساعدك. الجواب: أه، ينفع الخميس. لو محتاج أي حاجة تانية أنا هنا.";
  const tidied = tidyAssistantVoice(reply, "بت");
  assert(!tidied.includes("أنا سولينا"), "the introduction must go");
  assert(!tidied.includes("لو محتاج أي حاجة تانية"), "the service phrase must go");
  assert(tidied.includes("ينفع الخميس"), "the real answer must stay");
});

Deno.test("voice: a deliverable keeps its own sign-off", () => {
  const email = "أهلاً أستاذ محمود،\nبعتذر عن التأخير في الرد. الشغل هيسلّم يوم الخميس.\nتحت أمرك في أي وقت.";
  const tidied = tidyAssistantVoice(email, "اكتب إيميل لعميل");
  assert(tidied.includes("تحت أمرك في أي وقت"), "the user's own email must keep its sign-off");
  assert(tidied.includes("الشغل هيسلّم يوم الخميس"), "the email must survive untouched");
});

Deno.test("voice: the example bank never teaches a self-introduction or a service phrase", async () => {
  const bank = await Deno.readTextFile(new URL("./egyptian_examples.ts", import.meta.url));
  assert(!bank.includes("أنا سولينا"), "an example opens with the name");
  assert(!bank.includes("أقدر أساعدك في"), "an example lists capabilities");
  assert(!bank.includes("أنا هنا لمساعدتك"), "an example uses a service phrase");
});

Deno.test("voice: the layer carries the hard self-reference rules", () => {
  assert(EGYPTIAN_PERSONA_LAYER.includes("مفيش كلام عن نفسك"), "the section is missing");
  assert(EGYPTIAN_PERSONA_LAYER.includes("ممنوع عبارات الخدمة"), "the service-phrase rule is missing");
  assert(EGYPTIAN_PERSONA_LAYER.includes("مفيش جملة فشل") || EGYPTIAN_PERSONA_LAYER.includes("جملة فشل"), "the failure-sentence rule is missing");
});
