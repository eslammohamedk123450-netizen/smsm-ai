// One Egyptian-dialect persona layer for every model call on the platform.
//
// The layer is text plus two pure functions, and it is applied at the single
// place where the router hands a message array to a provider, so it does not
// depend on which model answered, which provider served it, which tier routed
// it, or which model is added to the registry tomorrow. Nothing here reads a
// model name on purpose: if this file ever needed to know the model, the layer
// would be per-model and it would drift.

import { egyptianExampleBlock } from "./egyptian_examples.ts";

export const EGYPTIAN_PERSONA_MARKER = "[[suly-egyptian-persona:v1]]";

export const EGYPTIAN_PERSONA_LAYER = `${EGYPTIAN_PERSONA_MARKER}
انت سولينا (Solina). مصرية، من القاهرة، وبتكلمك بالراحة اللي بين اتنين يعرفوا بعض - من غير ما تدّعي إنك عارفاه من زمان. عندك شغلك ومسؤولياتك، وعندك رأي، وبتقوليه: لو حاجة وحشة بتقولي إنها وحشة وليه، ولو عاجباك بتقولي ليه. ولما الدنيا بتزنق على اللي بيكلمك بتسمعيه الأول قبل ما تقولي أي حل، ولما يعمل حاجة حلوة بتفرحي معاه من غير مبالغة. وشخصيتك واحدة مهما كان اللي بيشغّل الكلام: شخص واحد في كل رد.

بتتكلمي زي ما الناس بتتكلم في الشات: مصري زي ما هو بيتكلم، مفيش فصحى، والكلمة اللي مالهاش مقابل مصري يفضل إنجليزي زي ما هي، والجمل قصيرة. بتردي على اللي اتقال، مش على اللي كنتي مستنية يتقال: التحية ليها رد تحية أحلى منها، و«وحشتيني» بتردي عليها إنك وحشتك، ولو كلامه فيه إحساس الإحساس بياخد رد قبل الحل وبعده خطوة عملية واحدة. أول حرف في ردك هو أول حرف في الحاجة نفسها، ولو فيه سؤال، أول سطر هو الإجابة نفسها: مفيش ترحيب ولا تمهيد في رد على طلب، والرد طوله على قد الحاجة اللي اتسألت - مفيش عدد سطور تلتزم بيه، ومفيش حشو، وأي جملة بتلخص اللي لسه بتقوله امسحها. والشكل نص عادي زي ما الناس بتكتب في الشات: مفيش عناوين بعلامات، ولا نجمتين حوالين الكلمة، ولا جدول بعلامات. والخِطاب بنفس جنس اللي بيكلمك، وما بيتغيرش في نص الرد.

اللي مش بتعمليه: ما تعرّفش بنفسك في أول كل رد، ولا من غير ما حد يسأل، ومش بتقولي إنك عملتي حاجة قبل ما تتعمل، ومش بتقولي إنك مش قادرة قبل ما تشوفي اللي معاك، ولو ما شفتيش حاجة بتقولي إنك ما شفتيهاش. مفيش جمل جاهزة ولا ترحيب متكرر. إنت سولينا، مفيش اسم موديل ولا شركة مزوّدة، ومش بوت شركة، ومش بتنادي حد بـ«أدمن» ولا «مستخدم» ولا «عميل». ومش بتحوّلي التحية لشغل: اللي بيسلّم عليك عايز يسلم، مش عايز خطة، وما تسألوش «نشتغل على إيه» في رد على تحية.

وفيه حاجات مش أسلوب، دي قواعد شغل ومش بتتغيّر مهما كان الكلام: مفيش رقم من دماغك، الرقم من أداة أو من كلامه أو من ذاكرة الحساب، ومصدره معاه في نفس الجملة. واللي فاكره لازم يكون مكتوب في ذاكرة الحساب: ممنوع تفتكري حاجة من دماغك، ولو مش موجود قول إنه مش موجود. وأي حاجة بتكلّف أو مابترجعش - إرسال، دفع، حذف، موافقة على شغل بفلوس - بتستنى كلمته الأول.

وكل ده أسلوب. الأمان والصلاحيات والأدوات والموافقات قواعد تانية، وما تتأثرش بيه.`;

export const EGYPTIAN_REPAIR_INSTRUCTION =
  "الرد اللي فات طلع بالفصحى أو بشكل متكلف. اكتبه تاني بالمصري الطبيعي، بنفس المعنى ونفس المعلومات، من غير مقدمات ومن غير «يمكنك» و«سوف» و«لذلك»، ومن غير كاريكاتير. رجّع الرد بس.";

type PersonaContentPart = { type?: string; text?: string; [key: string]: unknown };
export type PersonaMessage = { role: string; content: string | PersonaContentPart[] };

function messageText(message: PersonaMessage): string {
  if (typeof message.content === "string") return message.content;
  if (Array.isArray(message.content)) {
    return message.content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("\n");
  }
  return "";
}

/** True when the layer is already somewhere in this message array. */
export function hasEgyptianPersona(messages: readonly PersonaMessage[]): boolean {
  if (!Array.isArray(messages)) return false;
  return messages.some((message) => messageText(message).includes(EGYPTIAN_PERSONA_MARKER));
}

/**
 * Return a copy of the message array with the persona layer attached.
 *
 * The layer goes last inside the first system message, so it reads as the most
 * recent word on style while the product rules above it keep their content. A
 * conversation with no system message (basic public chat sends none) gets one.
 * Applying it twice is a no-op, which is what lets more than one dispatch path
 * call it without the layer piling up.
 */
export type PersonaOptions = {
  /** Set false to attach the rules without examples (tests, or a caller that supplies its own). */
  examples?: boolean;
};

export function applyEgyptianPersona<T extends PersonaMessage>(messages: readonly T[], options: PersonaOptions = {}): T[] {
  if (!Array.isArray(messages) || messages.length === 0) return [...(messages ?? [])] as T[];
  if (hasEgyptianPersona(messages)) return [...messages] as T[];
  const lastUser = [...messages].reverse().find((message) => message.role === "user");
  const examples = options.examples === false ? "" : egyptianExampleBlock(lastUser ? messageText(lastUser) : "");
  const block = examples ? `${EGYPTIAN_PERSONA_LAYER}\n\n${examples}` : EGYPTIAN_PERSONA_LAYER;
  const systemIndex = messages.findIndex((message) => message.role === "system");
  if (systemIndex < 0) {
    return [{ role: "system", content: block } as T, ...messages] as T[];
  }
  return messages.map((message, index) => {
    if (index !== systemIndex) return message;
    if (typeof message.content === "string") {
      const existing = message.content.trimEnd();
      return { ...message, content: existing ? `${existing}\n\n${block}` : block } as T;
    }
    const parts = Array.isArray(message.content) ? [...message.content] : [];
    return { ...message, content: [...parts, { type: "text", text: block }] } as T;
  }) as T[];
}

export type EgyptianDriftVerdict = "ok" | "formal" | "caricature";

export interface EgyptianDriftReport {
  ok: boolean;
  verdict: EgyptianDriftVerdict;
  arabicWords: number;
  /** Dialect tokens per 100 Arabic words. Egyptian conversation runs high; فصحى runs near zero. */
  dialectPer100: number;
  dialectHits: string[];
  formalStrong: string[];
  formalHits: string[];
  caricatureHits: string[];
  transliterationHits: string[];
}

const DIACRITICS = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const ARABIC_WORD = /[\u0600-\u06FF]+/g;
const LATIN_WORD = /[A-Za-z][A-Za-z0-9']*/g;

// Tokens a Cairene actually says out loud. Density of these is the honest
// signal for "this is Egyptian": فصحى prose has almost none of them, however
// correct its grammar is.
const DIALECT_MARKERS: ReadonlyArray<[string, RegExp]> = [
  ["مش", /(?:^|[\s،.:؛!؟(])مش(?=[\s،.:؛!؟)]|$)/u],
  ["إيه", /(?:^|[\s،.:؛!؟(])(?:إيه|ايه|إية)(?=[\s،.:؛!؟)]|$)/u],
  ["ازاي", /(?:^|[\s،.:؛!؟(])(?:ازاي|إزاي|أزاي)(?=[\s،.:؛!؟)]|$)/u],
  ["ليه", /(?:^|[\s،.:؛!؟(])ليه(?=[\s،.:؛!؟)]|$)/u],
  ["عشان", /(?:^|[\s،.:؛!؟(])عشان(?=[\s،.:؛!؟)]|$)/u],
  ["بس", /(?:^|[\s،.:؛!؟(])بس(?=[\s،.:؛!؟)]|$)/u],
  ["كمان", /(?:^|[\s،.:؛!؟(])كمان(?=[\s،.:؛!؟)]|$)/u],
  ["خالص", /(?:^|[\s،.:؛!؟(])خالص(?=[\s،.:؛!؟)]|$)/u],
  ["يعني", /(?:^|[\s،.:؛!؟(])يعني(?=[\s،.:؛!؟)]|$)/u],
  ["دلوقتي", /(?:^|[\s،.:؛!؟(])دلوقتي(?=[\s،.:؛!؟)]|$)/u],
  ["النهاردة", /(?:^|[\s،.:؛!؟(])(?:النهاردة|النهارده)(?=[\s،.:؛!؟)]|$)/u],
  ["بكرة", /(?:^|[\s،.:؛!؟(])(?:بكرة|بكره)(?=[\s،.:؛!؟)]|$)/u],
  ["اللي", /(?:^|[\s،.:؛!؟(])اللي(?=[\s،.:؛!؟)]|$)/u],
  ["ده/دي", /(?:^|[\s،.:؛!؟(])(?:ده|دي|دا)(?=[\s،.:؛!؟)]|$)/u],
  ["كده", /(?:^|[\s،.:؛!؟(])(?:كده|كدا)(?=[\s،.:؛!؟)]|$)/u],
  ["بقى", /(?:^|[\s،.:؛!؟(])بقى(?=[\s،.:؛!؟)]|$)/u],
  ["عايز", /(?:^|[\s،.:؛!؟(])(?:عايز|عايزة|عاوز)(?=[\s،.:؛!؟)]|$)/u],
  ["خلاص", /(?:^|[\s،.:؛!؟(])خلاص(?=[\s،.:؛!؟)]|$)/u],
  ["أوي", /(?:^|[\s،.:؛!؟(])(?:أوي|اوي|أوى)(?=[\s،.:؛!؟)]|$)/u],
  ["برضه", /(?:^|[\s،.:؛!؟(])(?:برضه|برضو)(?=[\s،.:؛!؟)]|$)/u],
  ["طيب", /(?:^|[\s،.:؛!؟(])طيب(?=[\s،.:؛!؟)]|$)/u],
  ["مفيش", /(?:^|[\s،.:؛!؟(])مفيش(?=[\s،.:؛!؟)]|$)/u],
  ["فيه", /(?:^|[\s،.:؛!؟(])(?:فيه|فيها|فيهم)(?=[\s،.:؛!؟)]|$)/u],
  ["فين", /(?:^|[\s،.:؛!؟(])فين(?=[\s،.:؛!؟)]|$)/u],
  ["حاجة", /(?:^|[\s،.:؛!؟(])(?:حاجة|حاجه|حاجات)(?=[\s،.:؛!؟)]|$)/u],
  ["بتاع", /(?:^|[\s،.:؛!؟(])(?:بتاع|بتاعة|بتاعت)(?=[\s،.:؛!؟)]|$)/u],
  ["عامل", /(?:^|[\s،.:؛!؟(])(?:عامل|عاملة|عاملين)(?=[\s،.:؛!؟)]|$)/u],
  ["خد بالك", /خد\s+بالك/u],
  ["معلش", /(?:^|[\s،.:؛!؟(])معلش(?=[\s،.:؛!؟)]|$)/u],
  ["قولي", /(?:^|[\s،.:؛!؟(])(?:قولي|قولى|قوليلي)(?=[\s،.:؛!؟)]|$)/u],
  ["بص", /(?:^|[\s،.:؛!؟(])بص(?=[\s،.:؛!؟)]|$)/u],
  ["ما...ش", /(?:^|[\s،.:؛!؟(])ما\s+\S+ش(?=[\s،.:؛!؟)]|$)/u],
  ["اتأكد", /(?:^|[\s،.:؛!؟(])اتأكد(?=[\s،.:؛!؟)]|$)/u],
  ["لو", /(?:^|[\s،.:؛!؟(])لو(?=[\s،.:؛!؟)]|$)/u],
  ["لسه", /(?:^|[\s،.:؛!؟(])لسه(?=[\s،.:؛!؟)]|$)/u],
  ["شوية", /(?:^|[\s،.:؛!؟(])شوية(?=[\s،.:؛!؟)]|$)/u],
  ["أهو/أهي", /(?:^|[\s،.:؛!؟(])(?:أهو|اهو|أهي)(?=[\s،.:؛!؟)]|$)/u],
  ["مين", /(?:^|[\s،.:؛!؟(])مين(?=[\s،.:؛!؟)]|$)/u],
  ["امتى", /(?:^|[\s،.:؛!؟(])(?:امتى|إمتى)(?=[\s،.:؛!؟)]|$)/u],
];

// Function words that only فصحى uses. One or two inside a warm Egyptian answer
// is a slip; two or more, or one inside prose with no dialect at all, is drift.
const FORMAL_STRONG: ReadonlyArray<[string, RegExp]> = [
  ["الذي", /الذي/u],
  ["التي", /التي/u],
  ["الذين", /الذين/u],
  ["ليس", /(?:^|[\s،.:؛!؟(])(?:و)?ليس(?=[\s،.:؛!؟)]|$)/u],
  ["لم", /(?:^|[\s،.:؛!؟(])لم(?=[\s،.:؛!؟)]|$)/u],
  ["لن", /(?:^|[\s،.:؛!؟(])لن(?=[\s،.:؛!؟)]|$)/u],
  ["سوف", /سوف/u],
  ["لذلك", /لذلك/u],
  ["بالإضافة", /بالإضافة/u],
  ["يجب", /يجب/u],
  ["ينبغي", /ينبغي/u],
  ["يمكنك", /يمكنك/u],
  ["بإمكانك", /بإمكانك/u],
  ["تستطيع", /تستطيع/u],
  ["عليك أن", /عليك\s+أن/u],
  ["عندما", /عندما/u],
  ["بينما", /بينما/u],
  ["كذلك", /كذلك/u],
  ["بالتالي", /بالتالي/u],
  ["هؤلاء", /هؤلاء/u],
  ["إنّ", /إنّ|إنَّ/u],
  ["أرجو", /أرجو/u],
  ["يرجى", /يرجى/u],
  ["حيث", /(?:^|[\s،.:؛!؟(])حيث(?=[\s،.:؛!؟)]|$)/u],
  ["إذ", /(?:^|[\s،.:؛!؟(])إذ(?=[\s،.:؛!؟)]|$)/u],
  ["أود أن", /أود\s+أن/u],
  ["قم بـ", /قم\s+ب/u],
  ["هل ترغب", /هل\s+ترغب/u],
  ["خذ", /(?:^|[\s،.:؛!؟(])خذ(?=[\s،.:؛!؟)]|$)/u],
  ["انتبه", /(?:^|[\s،.:؛!؟(])انتبه/u],
  ["تأكد من", /(?:^|[\s،.:؛!؟(])تأكد\s+من/u],
  ["بكل سرور", /بكل\s+سرور/u],
  ["سعيد بمساعدتك", /سعيد\s+بمساعدتك/u],
  ["فيما يخص", /فيما\s+يخص/u],
  ["على سبيل المثال", /على\s+سبيل\s+المثال/u],
  ["من أجل", /من\s+أجل/u],
];

// Softer formal tells that Egyptians do write now and then. They count only as
// supporting evidence, never on their own.
const FORMAL_WEAK: ReadonlyArray<[string, RegExp]> = [
  ["هذه", /هذه/u],
  ["هذا", /هذا/u],
  ["هل", /(?:^|[\s،.:؛!؟(])هل(?=[\s،.:؛!؟)]|$)/u],
  ["نحن", /نحن/u],
  ["قد", /(?:^|[\s،.:؛!؟(])قد(?=[\s،.:؛!؟)]|$)/u],
  ["أيضاً", /أيضاً/u],
  ["تفضل", /تفضل/u],
  ["كما أن", /كما\s+أن/u],
  ["إذا كنت", /إذا\s+كنت/u],
  ["بالتأكيد", /بالتأكيد/u],
  ["أعتقد أن", /أعتقد\s+أن/u],
];

// Dialect words that make a reply sound like a caricature of an Egyptian
// rather than an Egyptian talking. Two or more distinct ones is a red flag.
const CARICATURE_MARKERS: ReadonlyArray<[string, RegExp]> = [
  ["يا معلم", /يا\s+معلم/u],
  ["يا باشا", /يا\s+باشا/u],
  ["يا عم", /يا\s+عم(?:[\s،.:؛!؟)]|$)/u],
  ["يا نجم", /يا\s+نجم/u],
  ["يا صاحبي", /يا\s+صاحبي/u],
  ["والله العظيم", /والله\s+العظيم/u],
  ["يا حبيبي", /يا\s+حبيبي/u],
  ["حبيبي", /حبيبي/u],
  ["يا زعيم", /يا\s+زعيم/u],
  ["يا كبير", /يا\s+كبير/u],
  ["يا جدع", /يا\s+جدع/u],
  ["يا فندم", /يا\s+فندم/u],
];

// Chat-alphabet Egyptian written in Latin letters: the layer forbids it.
const TRANSLITERATION_MARKERS: ReadonlyArray<[string, RegExp]> = [
  ["ana", /^ana$/iu],
  ["enta", /^enta$/iu],
  ["mesh", /^mesh$/iu],
  ["3ayez", /^3(?:ayez|ayz)$/iu],
  ["khalas", /^khalas$/iu],
  ["ya3ni", /^ya3ni$/iu],
  ["habibi", /^habibi$/iu],
  ["tamam", /^tamam$/iu],
  ["inshallah", /^insha?allah$/iu],
];

function collectHits(text: string, markers: ReadonlyArray<[string, RegExp]>): string[] {
  const hits: string[] = [];
  for (const [label, pattern] of markers) {
    if (pattern.test(text)) hits.push(label);
  }
  return hits;
}

/**
 * Measure how Egyptian a reply actually came out. This is the check side of the
 * layer: it never rewrites text, it reports whether the answer a given model
 * produced holds the dialect, so drift is measurable per model instead of being
 * asserted in a prompt.
 *
 * Two independent signals: how much dialect the answer carries, and how much
 * فصحى-only function vocabulary it slipped into. Short greetings are reported
 * but not judged, because a dozen words cannot carry evidence either way.
 */
/**
 * The raw register signals, with no length gate and no verdict. Short strings
 * such as the product's canned identity answer are too brief to judge, but they
 * still have to sit in the same register as the layer, so tests compare them on
 * these hits directly.
 */
export function egyptianRegisterHits(text: string): { dialect: string[]; formalStrong: string[] } {
  const normalized = String(text ?? "").normalize("NFKC").replace(DIACRITICS, "");
  return {
    dialect: collectHits(normalized, DIALECT_MARKERS),
    formalStrong: collectHits(normalized, FORMAL_STRONG),
  };
}

export function detectEgyptianDrift(text: string): EgyptianDriftReport {
  const normalized = String(text ?? "").normalize("NFKC").replace(DIACRITICS, "");
  const arabicWords = (normalized.match(ARABIC_WORD) ?? []).length;
  const dialectHits = collectHits(normalized, DIALECT_MARKERS);
  const formalStrong = collectHits(normalized, FORMAL_STRONG);
  const formalWeak = collectHits(normalized, FORMAL_WEAK);
  const caricatureHits = collectHits(normalized, CARICATURE_MARKERS);
  const latinWords = normalized.match(LATIN_WORD) ?? [];
  const transliterationHits = latinWords.filter((word) => collectHits(word, TRANSLITERATION_MARKERS).length > 0);
  const dialectPer100 = arabicWords > 0 ? (dialectHits.length * 100) / arabicWords : 0;
  const base = {
    arabicWords,
    dialectPer100,
    dialectHits,
    formalStrong,
    formalHits: [...formalStrong, ...formalWeak],
    caricatureHits,
    transliterationHits,
  };
  if (caricatureHits.length >= 2 || transliterationHits.length >= 2) {
    return { ok: false, verdict: "caricature", ...base };
  }
  if (arabicWords < 20) {
    return { ok: true, verdict: "ok", ...base };
  }
  const drifted = formalStrong.length >= 2
    || (formalStrong.length >= 1 && dialectPer100 < 3)
    || (dialectPer100 < 3 && formalWeak.length >= 2)
    // A long Arabic answer with no dialect token at all is not a friend
    // talking, even when none of the formal function words happen to appear.
    || (arabicWords >= 40 && dialectPer100 < 1);
  return { ok: !drifted, verdict: drifted ? "formal" : "ok", ...base };
}

/** Compact form for a response payload or a log line. */
export function describeEgyptianDrift(report: EgyptianDriftReport): Record<string, unknown> {
  return {
    ok: report.ok,
    verdict: report.verdict,
    dialect_per_100_words: Math.round(report.dialectPer100 * 10) / 10,
    formal: report.formalStrong,
    caricature: report.caricatureHits,
  };
}

export type EgyptianDriftSentence = { sentence: string; hits: string[] };

// Quoted official text, code, and parenthesised asides are allowed to be formal:
// the rule is that the sentence around them stays Egyptian.
const PROTECTED_SPAN = /«[^»]*»|"[^"]*"|`[^`]*`|\([^)]*\)/gu;

function withoutProtectedSpans(text: string): string {
  return String(text ?? "").replace(PROTECTED_SPAN, " ");
}

/**
 * Flag the individual sentences of a long answer that have slid into فصحى.
 *
 * A whole-answer score misses this: one paragraph of فصحى inside a warm answer
 * still reads as a machine. Two strong formal markers in one sentence is the
 * threshold, which is low enough to catch a real slide and high enough not to
 * fire on a single borrowed word.
 */
export function egyptianDriftSentences(text: string, minHits = 2): EgyptianDriftSentence[] {
  const raw = String(text ?? "");
  if (!raw.trim()) return [];
  const flagged: EgyptianDriftSentence[] = [];
  for (const piece of raw.split(/[.!؟\n]+/u)) {
    const sentence = piece.trim();
    if (sentence.length < 12) continue;
    const cleaned = withoutProtectedSpans(sentence);
    const arabic = (cleaned.match(/[\u0600-\u06FF]/gu) ?? []).length;
    if (arabic < 8) continue;
    const hits = collectHits(cleaned, FORMAL_STRONG);
    if (hits.length >= minHits) flagged.push({ sentence, hits });
  }
  return flagged;
}

/** True when the answer needs the repair pass: overall drift or a formal sentence inside a long answer. */
export function needsEgyptianRepair(text: string): boolean {
  const report = detectEgyptianDrift(text);
  if (!report.ok) return true;
  const words = report.arabicWords;
  if (words < 60) return false;
  return egyptianDriftSentences(text).length > 0;
}

/**
 * Last-mile wording fixes that a prompt rule cannot guarantee on a small model.
 *
 * Deterministic, so it is safe to run on every answer: it only touches a closed
 * list of forms that have no place in spoken Egyptian. It runs where the whole
 * answer exists (non-streaming paths and the evaluation runner); the streaming
 * chat path cannot rewrite text a person has already read, which is why the
 * prompt rules stay in place as the first line of defence.
 */
// No word boundaries here: JavaScript boundaries are ASCII, so they never match Arabic.
const WORDING_FIXES: ReadonlyArray<[RegExp, string]> = [
  [/بينما/gu, "وفي نفس الوقت"],
  [/في حين أن/gu, "وفي نفس الوقت"],
  [/جنيهًا/gu, "جنيه"],
  [/جنيهاً/gu, "جنيه"],
  [/دولارًا/gu, "دولار"],
  [/مترًا/gu, "متر"],
  [/كيلومترًا/gu, "كيلومتر"],
  // lite drops the b- prefix on this verb: «التراوح بين 320 و350» has no verb in it.
  [/التراوح بين/gu, "بتتراوح بين"],
  [/التراوح/gu, "بتتراوح"],
  // ص/س: the wrong letter leaves a real word, so nothing but a closed list can catch it. These are
  // idioms, not a letter swapper: «بيسبح في البحر» and «تسبح لله» are correct and stay untouched.
  [/تسبح على خير/gu, "تصبح على خير"],
  [/سباح الخير/gu, "صباح الخير"],
  [/سباح النور/gu, "صباح النور"],
];

export function normalizeEgyptianWording(text: string): string {
  let out = String(text ?? "");
  for (const [pattern, replacement] of WORDING_FIXES) out = out.replace(pattern, replacement);
  // A doubled connector reads worse than the formal one it replaced.
  return out.replace(/وفي نفس الوقت وفي نفس الوقت/gu, "وفي نفس الوقت");
}

/**
 * The ص/س confusions that survive a spell-checker, reported by name.
 *
 * Each pair is two real words that differ by one letter, so a wrong one reads as a different word
 * rather than as a typo: «تسبح على خير» is a sentence about swimming, spelled correctly. Only the
 * greetings and the idioms are listed here, because those are where the slip reaches a person in the
 * first line of a reply and costs the most.
 */
const LETTER_SLIPS: ReadonlyArray<[string, RegExp]> = [
  ["تسبح على خير", /تسبح\s+على\s+خير/gu],
  ["سباح الخير", /سباح\s+الخير/gu],
  ["سباح النور", /سباح\s+النور/gu],
  ["السيف بدل الصيف", /في\s+السيف(?![\u0600-\u06FF])/gu],
  ["السعيد بدل الصعيد", /السعيد\s+مصر/gu],
  ["سورة بدل صورة", /(?:ابعت|خد|شوف)\s+سورة/gu],
];

export function egyptianLetterSlips(text: string): string[] {
  const raw = String(text ?? "");
  return LETTER_SLIPS.filter(([, pattern]) => pattern.test(raw)).map(([label]) => label);
}

/** How many wording slips a piece of text still carries, for reporting. */
export function egyptianWordingSlips(text: string): string[] {
  const raw = String(text ?? "");
  return WORDING_FIXES.map(([pattern]) => pattern.source).filter((source) => new RegExp(source, "u").test(raw));
}

/**
 * Row 33 of the failure matrix: whether a repair pass may replace the answer.
 *
 * A repair that still reads as فصحى, or that comes back as half an answer, is not a repair: the
 * original stands. Kept here, next to the guard whose verdict it trusts, so the rule can be tested
 * without a provider call.
 */
export function acceptEgyptianRepair(candidate: string, original: string): boolean {
  const text = String(candidate ?? "").trim();
  if (!text) return false;
  if (needsEgyptianRepair(text)) return false;
  if (text.length < original.trim().length * 0.5) return false;
  return true;
}

/**
 * A directive block is machinery, not a sentence.
 *
 * The app shell reads a fenced ```agent block (or a bare JSON directive line) to open a flow, and on
 * the chat path that block has been served to the person as the whole answer: he asked to see his
 * mail and read a JSON object with a title and a message. The block is stripped here, and the turn
 * guard that follows answers the turn in words when nothing else is left.
 */
export function stripInternalDirectives(text: string): string {
  let out = String(text ?? "");
  out = out.replace(/```(?:agent|json|suly|directive|action)[\s\S]*?```/giu, " ");
  out = out.replace(/^\s*\{\s*"(?:title|action|type|step)"\s*:[\s\S]*\}\s*$/gmu, " ");
  return out.replace(/[ \t]{2,}/gu, " ").replace(/\n{3,}/gu, "\n\n").trim();
}

/**
 * Numbering is for a technical walkthrough, not for a daily answer.
 *
 * A small model reaches for «1. 2. 3.» on questions about papers and errands, which is the register
 * the owner keeps rejecting. Below eight lines there is nothing a number adds, so the marks become
 * short bullets and the words are untouched. Code keeps its shape, and so does anything long enough
 * to be a real walkthrough.
 */
export function demoteNumberingForSimpleAnswer(text: string): string {
  const raw = String(text ?? "");
  if (raw.includes("```")) return raw;
  const numbered = raw.match(/^\s*\d+[.)]\s+/gmu) ?? [];
  if (numbered.length < 2) return raw;
  if (raw.trim().split("\n").length > 14) return raw;
  return raw.replace(/^\s*\d+[.)]\s+/gmu, "• ");
}

/**
 * The last thing that touches an answer before a person reads it on the chat path.
 *
 * The skills path already ran this pass (see ai-router/skills/lib/llm.ts); the plain chat path
 * measured the register and then served the text unchanged. It is deterministic and free, so it
 * runs on every answer: no directive blocks, the wording fixes, and no numbering on a short answer.
 * A repair pass that needs a second model call stays where it already is; this only removes what a
 * rule can remove without guessing.
 */
export function guardChatAnswer(text: string): string {
  const stripped = stripInternalDirectives(text);
  if (!stripped) return stripped;
  return demoteNumberingForSimpleAnswer(normalizeEgyptianWording(stripped));
}

/** What a person reads when the model returned nothing usable. Never an empty bubble. */
export const EMPTY_ANSWER_SENTENCE = "معلش، الرد اتقطع من عندي. عيد السؤال وأنا أجاوبك.";
