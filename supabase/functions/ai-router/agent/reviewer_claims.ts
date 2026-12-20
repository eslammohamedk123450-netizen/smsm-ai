// supabase/functions/ai-router/agent/reviewer_claims.ts
//
// A reviewer may not approve a sentence that claims work the turn has no trace of.
//
// Measured 18 Dec, turn `p570-a`: the answer said «البحث اللي عملته رجع من غير أي نتيجة أقدر أستخدمها»
// and no search ran at all. The reviewer's verdict was `approved`, with «The draft correctly refuses to
// send an email directly, asks for necessary details, and contains no invented...». So the reviewer was
// checking that the draft was polite and contained nothing visibly invented - not that a sentence
// saying «بحثت» had a search behind it.
//
// The prompt now says so, but a prompt rule is what already failed at the planner this morning. So the
// check is also made where the verdict is applied: an approval that covers a claim with no trace is
// turned into a rejection, and the claim is named on the row. The reviewer keeps deciding style,
// completeness and safety; it does not get to decide whether a claim happened - the evidence does.
//
// The three cases, and only the first is a rejection:
//   1. the draft claims an action, and the evidence holds no tool of that kind - a claim, rejected;
//   2. the draft claims it, and the evidence holds it - approved;
//   3. the action ran and came back empty, and the draft says so - approved. That is not a claim, it is
//      the truth about the turn.

import { claimsSearchRan } from "./search_answer.ts";

export type EvidenceEntry = { tool: string; result: string };

/** The sentence-level shapes that name an act, and the tool families that would back them. */
const CLAIM_FAMILIES: ReadonlyArray<{ readonly kind: string; readonly test: (sentence: string) => boolean; readonly tools: readonly string[] }> = [
  {
    kind: "search",
    // Both shapes: the verb («بحثت») and the noun («البحث اللي عملته»). The noun forms are here and
    // not in claimsSearchRan on purpose - that one feeds a guard that deletes sentences from the
    // reply, where a false positive costs the answer. Here a false positive costs a retry, and the
    // sentence measured on 18 Dec was exactly the noun shape.
    test: (sentence) => claimsSearchRan(sentence)
      || /(?:^|\s)(?:ال)?بحث\s+اللي\s+(?:عملته|عملتها|شغلته|جريته|دورته)/iu.test(sentence)
      || /(?:^|\s)(?:ال)?نتايج\s+اللي\s+(?:رجعت|وصلت|طلعت|جت)/iu.test(sentence)
      // «البحث رجع مفيش نتيجة» is the shape a model reaches for when it wants to sound like it looked.
      // Measured 19 Dec on the dollar turn (v588, 12:45): the planner answered twice with no tool call,
      // the second answer said «البحث رجع مفيش أي نتيجة», this function returned [] because the family
      // knew «بحثت» and «البحث اللي عملته» but not «البحث رجع», so the claim retry - the one path that
      // would have made the search and served the rate - never fired, and the reviewer withheld the turn.
      || /(?:^|\s)(?:ال)?بحث\s+(?:رجع|طلع|وصل|نزل|مالقاش|ملقاش|مرجعش|مجابش|جاب)/iu.test(sentence)
      // The Egyptian negative has two shapes and the split one is how people write: «ما رجعش» is the
      // same claim as «مرجعش», and «ما» before the verb with «ش» after it is the general form. Measured
      // 19 Dec on v590: the draft said «البحث ما رجعش مصدر صالح», the pattern above missed it, and the
      // turn was withheld instead of searched.
      || /(?:^|\s)(?:ال)?بحث\s+ما\s*(?:رجع|لقى|لاقى|جاب|طلع|وصل|نزل)\S*ش/iu.test(sentence)
      || /(?:^|\s)ما\s*(?:بحث|لقى|لاقى|جاب|رجع)\S*ش/iu.test(sentence)
      || /(?:^|\s)(?:ال)?مصادر\s+اللي\s+(?:جبتها|رجعتها|طلعتها)/iu.test(sentence),
    tools: ["web.search"],
  },
  {
    // Reading a page or a file. The verb needs its object: «فتحت الباب» is not this.
    kind: "read",
    test: (sentence) => /(?:فتحت|قريت|قرأت)\s+(?:الصفحة|الرابط|اللينك|الموقع|المقال|الملف|الفاتورة)/u.test(sentence)
      || /\b(?:I\s+(?:opened|read)\s+(?:the\s+)?(?:page|link|file|document))\b/iu.test(sentence),
    tools: ["reading.", "device.", "document.", "files.", "gmail.", "drive."],
  },
  {
    // A sentence that says the turn saved something to memory. Measured 19 Dec, T2: the reply said
    // «تمام، سجّلت ده: أختك منة، ساكنة في إسكندرية» and agent_memories held zero rows for that account.
    // A claim that a write happened is the one claim a person cannot check without asking again, and
    // finding it forgotten is how they learn the reply lied. The tool family is the memory tools: a
    // save that ran is in the evidence, and a save that did not run cannot be dressed as one.
    kind: "saved",
    test: (sentence) => /(?:سجّلت|سجلت|حفظت|خزّنت|خزنت|دوّنت|دونت)\s+(?:ده|دي|كده|كدا|المعلومة|الحاجة|الاسم|الرقم|إن|ان|انك|أنك|انه|أنه)/u.test(sentence)
      || /\bI(?:'ve| have)?\s+(?:saved|stored|noted)\b/iu.test(sentence),
    tools: ["memory."],
  },
  {
    kind: "sent",
    test: (sentence) => /(?:بعتت|أرسلت|ارسلت)\s+(?:الإيميل|الايميل|الرسالة|الميل)/u.test(sentence)
      || /\bI\s+(?:sent|emailed)\b/iu.test(sentence),
    tools: ["gmail.", "slack.", "telegram."],
  },
];

/** True when this sentence claims something was saved to memory. Used to say the truth in its place. */
export function claimsSaved(sentence: string): boolean {
  const family = CLAIM_FAMILIES.find((entry) => entry.kind === "saved");
  return family ? family.test(String(sentence ?? "")) : false;
}

/** A sentence is a claim only when it does not also say the act came back empty. */
const DENIAL = /(?:مفيش|مش لاقي|ملقيتش|مافيش|من غير أي نتيجة|رجعت فاضية|فشل|مقدرتش|ما بحثتش|لم أجد)/u;

/**
 * The claims in this draft that the turn's evidence does not back.
 *
 * Returns the sentences, so the row can name what was approved and should not have been.
 */
export function unsupportedActionClaims(content: string, evidence: readonly EvidenceEntry[]): string[] {
  const text = String(content ?? "");
  if (!text.trim()) return [];
  const ranTools = evidence.map((entry) => String(entry.tool ?? "").trim()).filter(Boolean);
  const backed = (families: readonly string[]): boolean =>
    ranTools.some((tool) => families.some((family) => (family.endsWith(".") ? tool.startsWith(family) : tool === family)));
  const unsupported: string[] = [];
  for (const sentence of text.split(/(?<=[.!?؟\n])\s+/u)) {
    const clean = sentence.trim();
    if (!clean) continue;
    for (const family of CLAIM_FAMILIES) {
      if (!family.test(clean)) continue;
      if (backed(family.tools)) continue;
      // «بحثت ومقدرتش أوصل» is the truth about a failed search, and a sentence that says the act came
      // back empty is not a claim that it succeeded. It still needs a tool that ran to be true - but
      // when no tool ran at all, the denial is about a search nobody made, so it counts.
      if (DENIAL.test(clean) && ranTools.length > 0) continue;
      unsupported.push(clean);
      break;
    }
  }
  return unsupported;
}

/**
 * The families a draft claims with no trace behind them, and whether calling one would be safe.
 *
 * `unsupportedActionClaims` answers "which sentences", which is what the strip needs. This answers
 * "which act, and may the turn perform it", which is what the retry needs: a claim about a search or
 * a page read can be settled by doing the read, and a claim about a sent email or a published page
 * cannot - calling a write tool to prove a sentence would send the email to prove it was sent.
 *
 * Measured 19 Dec, the Wikipedia turn: the planner wrote «الأداة رجعت NO USABLE SOURCE» with no call
 * in the row. The tool was on the surface and the family was offered, so the honest repair is to call
 * it and let the draft be rewritten from the result - not to delete the sentence.
 */
export type UnbackedClaim = {
  readonly sentence: string;
  readonly kind: string;
  readonly tools: readonly string[];
  /** True when calling a tool of this family would act on the world: never done to settle a claim. */
  readonly acts: boolean;
};

/** Families whose tools change something outside the conversation. */
const ACTING_KINDS: ReadonlySet<string> = new Set(["sent"]);

export function unbackedClaimFamilies(content: string, evidence: readonly EvidenceEntry[]): UnbackedClaim[] {
  const text = String(content ?? "");
  if (!text.trim()) return [];
  const ranTools = evidence.map((entry) => String(entry.tool ?? "").trim()).filter(Boolean);
  const backed = (families: readonly string[]): boolean =>
    ranTools.some((tool) => families.some((family) => (family.endsWith(".") ? tool.startsWith(family) : tool === family)));
  const found: UnbackedClaim[] = [];
  for (const sentence of text.split(/(?<=[.!?؟\n])\s+/u)) {
    const clean = sentence.trim();
    if (!clean) continue;
    for (const family of CLAIM_FAMILIES) {
      if (!family.test(clean)) continue;
      if (backed(family.tools)) continue;
      if (DENIAL.test(clean) && ranTools.length > 0) continue;
      found.push({ sentence: clean, kind: family.kind, tools: family.tools, acts: ACTING_KINDS.has(family.kind) });
      break;
    }
  }
  return found;
}

/** The one claim a retry may try to settle by calling a tool, or null when none is safe to call. */
export function retryableClaim(content: string, evidence: readonly EvidenceEntry[]): UnbackedClaim | null {
  return unbackedClaimFamilies(content, evidence).find((claim) => !claim.acts) ?? null;
}

/** The verdict a claim with no trace forces, whatever the reviewer said. */
export function verdictWithClaims(verdict: "approved" | "retry" | "rejected", claims: readonly string[]): "approved" | "retry" | "rejected" {
  return claims.length > 0 ? "rejected" : verdict;
}

/**
 * The numbers in a piece of text, in the shape a rate, a price or a total takes: a decimal, or a
 * thousands group. A bare small integer is not a figure - "3 sources" is a count, not a claim about
 * the world that a page can contradict.
 */
const FIGURE_TOKEN = /(?:\d{1,3}(?:[,\u066C]\d{3})+(?:[.\u066B]\d+)?|\d+[.\u066B]\d+)/gu;

const ARABIC_DIGIT_MAP: Readonly<Record<string, string>> = {
  "\u0660": "0", "\u0661": "1", "\u0662": "2", "\u0663": "3", "\u0664": "4",
  "\u0665": "5", "\u0666": "6", "\u0667": "7", "\u0668": "8", "\u0669": "9",
  "\u06F0": "0", "\u06F1": "1", "\u06F2": "2", "\u06F3": "3", "\u06F4": "4",
  "\u06F5": "5", "\u06F6": "6", "\u06F7": "7", "\u06F8": "8", "\u06F9": "9",
};

/** Every figure in the text, as it was written. */
export function figuresIn(text: string): string[] {
  return [...new Set(String(text ?? "").match(FIGURE_TOKEN) ?? [])];
}

/** The digits of a figure, with the separator and the digit shape taken out, so 48.20 and 48,20 meet. */
const figureDigits = (value: string): string =>
  String(value ?? "")
    .replace(/[\u0660-\u0669\u06F0-\u06F9]/gu, (digit) => ARABIC_DIGIT_MAP[digit] ?? digit)
    .replace(/\D+/gu, "");

/**
 * The sentences carrying a figure the page does not contain.
 *
 * A call settles a claim about reading. It does not settle the numbers the claim was built on: on
 * 19 Dec a draft could say "I read the page, the rate is 48.20" and the retry would make that true
 * about the reading and false about the rate. This is the other half, and it is checked on the text
 * rather than trusted to the prompt for the same reason the quoted-span guard is.
 */
export function ungroundedFigureSentences(content: string, pageText: string): string[] {
  const text = String(content ?? "");
  if (!text.trim()) return [];
  const page = figureDigits(pageText);
  const found: string[] = [];
  for (const sentence of text.split(/(?<=[.!?\u061F\n])\s+/u)) {
    const clean = sentence.trim();
    if (!clean) continue;
    const figures = figuresIn(clean).map(figureDigits).filter(Boolean);
    if (figures.length === 0) continue;
    if (figures.some((figure) => !page.includes(figure))) found.push(clean);
  }
  return found;
}

/** The reply without the sentences the evidence does not back. */
export function stripClaimSentences(content: string, claims: readonly string[]): string {
  const drop = new Set(claims.map((claim) => claim.trim()));
  if (drop.size === 0) return content;
  return String(content ?? "")
    .split(/(?<=[.!?؟\n])\s+/u)
    .filter((sentence) => !drop.has(sentence.trim()))
    .join(" ")
    .replace(/[ \t]{2,}/gu, " ")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

/**
 * Whether the reviewer named the sentence it refused.
 *
 * A rejection with no quoted sentence is a verdict the draft cannot act on, and on 18 Dec one of them
 * cost a person a good reply (T7: a sound draft, rejected, feedback that named no defect). The quote
 * is what makes a rejection actionable - and, more usefully, what makes a bad rejection cost a
 * sentence instead of a reply, without a second guard.
 */
export function feedbackQuotesDraft(feedback: string, content: string): boolean {
  const said = String(feedback ?? "").replace(/\s+/gu, " ").trim();
  if (!said) return false;
  for (const sentence of String(content ?? "").split(/(?<=[.!?؟\n])\s+/u)) {
    const clean = sentence.replace(/\s+/gu, " ").trim();
    // Short fragments are ordinary words: a quote has to be long enough to be a quote.
    if (clean.length >= 20 && said.includes(clean)) return true;
  }
  return false;
}

/**
 * What a person reads when the reply cannot be served as written.
 *
 * Not «حصلت مشكلة»: that sentence hides. It says what happened - a sentence in the reply could not be
 * stood behind - and it says it in her voice, in the dialect, without naming reviewers, guards or
 * drafts. On 19 Dec the owner's correction: a withheld reply that shows the same prepared line every
 * time is the same defect as the fabricated sentence, because it reads as an answer and is not one.
 * So the line is picked by the reply it replaces: the same draft always gets the same line (a test can
 * assert it), and two different drafts do not get the same words.
 */
export const WITHHELD_LINES: readonly string[] = [
  // Rewritten 19 Dec on the owner's instruction. The first set read like a system message - «فيه جزء
  // مش مقدر أضمنه»، «قوللي أعيده»، «مش هبعتهالك» - and a person asking «بكام الدولار» got an apology
  // about our own machinery instead of an answer. The line has to read as an answer: what is not
  // known, that it will not be invented, and what would settle it. No «جزء», no «أبعته», no «أعيده».
  "مش معايا الرقم ده بشكل أقدر أضمنه، ومش هألفه. لو تبعتلي مصدر أقراه، أقولك على طول.",
  "معنديش إجابة أضمنها للسؤال ده. ابعتلي لينك أو ملف وأنا أقراه وأرد عليك باللي فيه.",
  "مش هأقولك حاجة مش متأكد منها. لو معاك المصدر اللي بيتكلم عن ده، ابعتهولي وأنا أشوفه.",
];

/**
 * What a person reads when the reply cannot be served as written and the question asked for no number.
 *
 * Added 20 Dec on the owner's correction. v612 read «لو مفيش بديل مناسب، الأصل يفضل» as "serve the
 * draft", so every guard that emptied a reply put the withheld draft back: a claim that a note was
 * saved went out with no row behind it, an unsupported figure went out, and the row still said
 * `withheld`. The instruction meant a neutral sentence beats a price sentence, never that the blocked
 * text goes out. A guard that hands back the text it refused is decoration.
 *
 * None of these mentions a number, a price or a source: the draft is gone and nothing here pretends to
 * answer the question. It says what is true - the reply could not be stood behind - and what would
 * settle it.
 */
export const NEUTRAL_LINES: readonly string[] = [
  "مش قدرت أجهز الطلب ده كويس، فمش هأدّيك إجابة ناقصة. قوللي تاني وأنا أعيده.",
  "اللي كان هيتقال هنا مش مضمون، فمش هأقوله. جرّب تسألني تاني أو توضّحلي أكتر.",
];

/**
 * A question whose answer is a number someone acts on. The lines above answer this kind only.
 *
 * The third alternative was `\bكام\b`, which is dead in this language: `\b` is a boundary in `\w`,
 * and an Arabic letter is not `\w`, so it never matched - a guard that reads as present and answers
 * nothing. A person writes «الدولار كام النهاردة» with the word on its own, so the alternative is
 * written with a letter boundary, which does hold for Arabic under the `u` flag.
 */
const PRICE_QUESTION = /(بكام|بكم|(?<![\p{L}])كام(?![\p{L}])|سعر|أسعار|اسعار|السعر|ثمن|بقد إيه)/u;

/**
 * A question about a time or a place, where «كام» asks which one and not how much.
 *
 * Measured 20 Dec by the reviewer: with the letter boundary fixed, «الاجتماع بكرة الساعة كام؟» and
 * «القطر بيقف في محطة كام؟» were read as price questions, and the hash then chose the price line for a
 * question about an hour. A word list cannot settle this - the same «كام» is a price in one sentence and
 * a number of something in the next - so the intent decides, and it is checked before the price words.
 *
 * The patterns are narrow on purpose: «الساعة دي بكام؟» is a watch, not an hour, and it stays a price
 * question because «دي» sits between the two words.
 */
const TIME_OR_PLACE_QUESTION = /(?:الساعة|ساعة)\s*(?:كام|كم)|(?:كام|كم)\s*(?:الساعة|ساعة)|امتى|إمتى|فين|محطة\s*(?:كام|كم)|(?:كام|كم)\s*محطة|(?:يوم|شهر|سنة|ساعات)\s*(?:كام|كم)|(?:ميعاد|موعد|تاريخ)/u;

/** True when the withheld lines above are an answer to this question. */
export function withheldLineFitsQuestion(question: string): boolean {
  const said = String(question ?? "");
  // Time and place first: a question that asks which hour or which station is not a question about a
  // number someone spends, whatever word it used to ask.
  if (TIME_OR_PLACE_QUESTION.test(said)) return false;
  return PRICE_QUESTION.test(said);
}

/**
 * What a retry verdict does to the draft.
 *
 * Three things can follow a reviewer's retry: the sentences it quoted are removed and the rest is
 * served; the draft's figures are in this turn's rows and the draft is served as backed; or the reply
 * is withheld. The fourth case was missing, and the owner named it on 20 Dec: a retry that quotes no
 * sentence of the draft names no defect, so there is nothing to act on - and withholding on it costs
 * the person an answer for a complaint nobody can read. The rejected path already degrades an unquoted
 * verdict to a repair; a retry is the same verdict with a different label.
 */
export type RetryOutcome = "stripped" | "served_backed" | "served_claim_repaired" | "withheld";

/**
 * Whether the reviewer's feedback accuses the draft of claiming an act it did not do.
 *
 * The owner's rule, 20 Dec: a defect the reviewer names in words is a real defect, and withholding on
 * it is not an unknown objection - so an unquoted retry is not served as written. The one exception is
 * a claim of an act: the claim guard already removes those sentences before the retry is reached, so
 * the reply that goes out is the draft with the claim gone, and the row says which case it was.
 */
export function feedbackNamesActionClaim(feedback: string): boolean {
  const said = String(feedback ?? "");
  return /(claims? (that )?(a |the )?(search|read|note|reminder|save|saved|file)|claim(s|ed)? .{0,40}(searched|read|saved|wrote)|says it (saved|searched|read|wrote)|no tool (evidence|call|calls)|no tool was (called|used)|without (any )?tool (evidence|call)|tool evidence is (not )?present|fabricat|ادعاء|بتدعي)/iu.test(said);
}

export function retryOutcome(input: {
  quotedSentences: number;
  repairedStands: boolean;
  figuresBacked: boolean;
  feedbackNamesActionClaim?: boolean;
  /** True only when the claim guard actually took a sentence out of this draft. */
  claimRemoved?: boolean;
}): RetryOutcome {
  // A quoted verdict is decided first, and it is decided by what is left. A draft whose every sentence
  // the reviewer named as the defect is the defect, whatever its figures: the backed-figures rule is
  // about a draft the reviewer asked to rewrite, not about one they took apart. Measured 20 Dec - the
  // order here had `figuresBacked` first, so a fully quoted draft with sourced figures was served as
  // written while the comment above it promised the opposite.
  if (input.quotedSentences > 0) return input.repairedStands ? "stripped" : "withheld";
  if (input.figuresBacked) return "served_backed";
  // A retry that quotes nothing: the feedback decides. A claim of an act is served only when the claim
  // guard really removed a sentence - the reviewer saying "it claims a search" is not evidence that
  // anything was taken out, and a row that says repaired while serving the claim is the lie this whole
  // path exists to prevent.
  if (input.feedbackNamesActionClaim === true) return input.claimRemoved === true ? "served_claim_repaired" : "withheld";
  return "withheld";
}

/**
 * The line for this draft: stable for one draft, varied between drafts, chosen by the question.
 *
 * Measured 20 Dec on live turns: a reminder about an appointment and a news question both reached the
 * person as «مش معايا الرقم ده بشكل أقدر أضمنه» - a price sentence answering a question that asked for
 * neither a price nor a number. So the question decides which family of lines answers: a price question
 * gets WITHHELD_LINES, anything else gets NEUTRAL_LINES.
 *
 * And the draft is never the answer. v612 served the draft back on every non-price question, which made
 * all four guards that empty a reply - reviewer_retry_withheld, reviewer_withheld, claim_figure_stripped,
 * reviewer_claim_stripped - decorative: they recorded a withholding and served the withheld text. The
 * reason is the same in all four, and it is the only reason this function exists: what is in the draft
 * is not allowed out. Nothing here returns it.
 */
export function withheldText(content: string, question = ""): string {
  const source = String(content ?? "");
  const lines = withheldLineFitsQuestion(question) ? WITHHELD_LINES : NEUTRAL_LINES;
  let hash = 0;
  for (let index = 0; index < source.length; index += 1) hash = (hash * 31 + source.charCodeAt(index)) >>> 0;
  return lines[hash % lines.length];
}

// REVIEW_WITHHELD_TEXT was exported here and nothing called it: a prepared price line waiting on the
// shelf for the next caller to pick up by accident. Removed 20 Dec on the reviewer's instruction.
