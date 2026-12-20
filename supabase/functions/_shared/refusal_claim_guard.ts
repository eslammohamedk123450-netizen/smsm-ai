/**
 * A reply may not say this turn refused something when this turn did not.
 *
 * Measured 19 Dec on two turns (agent_workspace_steps 12:33:55Z and 14:22:17Z): the planner answered
 * «مقدرتش أجيب السعر دلوقتي – البحث اترفض في اللفة دي» with `refused: []`, `door_calls: 0`, web.search
 * listed on the surface it was offered with its argument schema, and a rule in the same prompt saying a
 * listed tool that covers the request is a call and not a refusal. Nothing in its context carried a
 * refusal, so the sentence was the model's own.
 *
 * The guard is narrow on purpose, and the narrowness is the whole design. Its question is NOT "may a
 * reply talk about a refusal?" - a reply may, and «البحث اترفض امبارح عشان الخدمة كانت واقفة» is a
 * statement about another day that can be true. Its question is only "does this sentence attribute a
 * refusal to THIS turn, and do this turn's own facts say nothing was refused?"
 *
 * Three things make a sentence this turn's:
 *   - an explicit marker in it: «في اللفة دي», «دلوقتي», «المرة دي», «في الطلب ده»;
 *   - or a tool call this turn that ran and completed, which is the turn saying it tried and worked;
 *   - and never a sentence that places the refusal somewhere else: «امبارح», «قبل كده», a policy, a plan.
 *
 * When the claim is false, the sentence goes. A sentence is the unit, because a sentence is what a
 * person reads as one thing. A claim sitting inside a sentence with other content is not cut out of it:
 * the reply goes to the exit's own failure sentence instead. Measured on the first version of this
 * guard, which removed a clause and left «مقدرتش أجيب السعر دلوقتي، ومش هقولك رقم من عندي» - and, on
 * the reviewer's fourth case, would have left a sentence beginning with «ف».
 */

export type RefusalFacts = {
  /** The families the door refused this turn, by name. Empty when nothing was refused. */
  readonly refused: readonly string[];
  /** Tool calls this turn that ran and came back as an error. */
  readonly toolErrors: number;
  /** Tool calls this turn that ran and completed. A turn that tried and worked cannot have refused. */
  readonly toolCompleted: number;
};

/** Whether this turn carries a refusal the reply is allowed to talk about. */
export function refusalHappened(facts: RefusalFacts): boolean {
  return facts.refused.length > 0 || facts.toolErrors > 0;
}

/**
 * The refusal word.
 *
 * Passive and impersonal forms only: «اترفض», «مرفوض», «اتمنع», «اتحجب». The active «رفض» is left out
 * on purpose - «المدير رفض الطلب» is a sentence about a person, and a guard that rewrote it would be
 * changing an answer that was true.
 */
const REFUSAL_WORD = /(?:ا?ترفض|مرفوض|اتمنع|متحجب|اتحجب|ممنوع|الرفض)/u;
/** What was refused, in the words a reply uses for a search or a tool. */
const REFUSED_SUBJECT = /(?:بحث|أداة|اداة|الأدوات|الادوات|الطلب|الخدمة|الخدمه|المصدر|النتيجة|النتيجه|الويب|الإنترنت|الانترنت)/u;

/** A sentence that places the refusal in this turn. */
const THIS_TURN = /(?:اللفة\s*دي|في\s*اللفة|دلوقتي|دلوقت|المرة\s*دي|في\s*الطلب\s*ده|الطلب\s*ده\s*دلوقتي)/u;
/**
 * A sentence that places the refusal somewhere else: another day, a policy, a plan, a past turn.
 *
 * This wins over everything. «الطلب ده مرفوض من سياسة الاستخدام» is about a policy that exists whether
 * or not this turn refused anything, and it may be exactly the answer the person needed.
 */
const NOT_THIS_TURN = /(?:امبارح|أمس|امس|قبل\s*كده|قبل\s*كدا|قبل\s*النهاردة|الأسبوع|الاسبوع|الشهر|السنة|سياسة|الشروط|شروط|الخطة|الخطه|الاشتراك|الاشتراك|باقتي|الباقة)/u;

/**
 * The noun: «الرفض جه من المزوّد».
 *
 * The adjective forms all name what was refused next to them; the noun carries its own subject, so it
 * needs the verb that makes it a statement about something that happened rather than a heading.
 */
const REFUSAL_NOUN = /الرفض\s*(?:جه|جاء|حصل|وصل|بقى|بقا|جاي|جاي)/u;

/** Whether this sentence claims a search or a tool was refused. */
export function claimsARefusal(sentence: string): boolean {
  if (REFUSAL_NOUN.test(sentence)) return true;
  return REFUSAL_WORD.test(sentence) && REFUSED_SUBJECT.test(sentence);
}

/**
 * A sentence that must not be touched even when it carries the words.
 *
 * Three shapes, and the first is the dangerous one: text inside «» or "" is somebody else's words -
 * often the person's own, quoted back - and removing it would delete what he said rather than a claim
 * the model made. The second is the same thing without the marks: a sentence that reports what was
 * said. The third is a question, which asks about a refusal instead of asserting one.
 */
const QUOTED = /«[^»]*»|"[^"]*"/u;
const REPORTED_SPEECH = /(?:قلت|قلتلي|قلت\s*لي|إنت\s*قلت|انت\s*قلت|قال|بتقول|بيقول)/u;
export function isProtectedFromRefusalClaim(sentence: string): boolean {
  if (/[؟?]\s*$/u.test(sentence)) return true;
  if (REPORTED_SPEECH.test(sentence)) return true;
  const quoted = sentence.match(QUOTED);
  if (quoted && claimsARefusal(quoted[0])) return true;
  return false;
}

/** Whether this sentence attributes that refusal to the turn that just ran. */
export function attributesRefusalToThisTurn(sentence: string, facts: RefusalFacts): boolean {
  if (NOT_THIS_TURN.test(sentence)) return false;
  if (THIS_TURN.test(sentence)) return true;
  // No marker either way, and this turn ran a tool that completed: the turn's own record says it tried
  // and worked, so a refusal with no time on it can only be about this turn.
  return facts.toolCompleted > 0;
}

/**
 * The filler that can sit around the claim without saying anything of its own.
 *
 * «البحث اترفض في اللفة دي» is the claim and nothing else; «البحث اترفض في اللفة دي، فمقدرتش أجيب السعر»
 * is the claim plus a sentence that has to be readable on its own. The difference is these words.
 */
const CLAIM_FILLER = /(?:في|فى|من|على|عن|اللي|التي|ده|دي|كده|كدا|عشان|علشان|بسبب|لسه|المرة|الطلب|دلوقتي|دلوقت)/u;

/** Whether anything besides the claim itself is left in the sentence. */
function hasWords(text: string): boolean {
  const rest = text
    .replace(REFUSAL_WORD, " ")
    .replace(REFUSED_SUBJECT, " ")
    .replace(THIS_TURN, " ")
    .replace(CLAIM_FILLER, " ")
    .replace(/[\s.,،؛:!؟?"'«»()\-–—]/gu, "")
    // What is left of «البحث» after the subject is taken out is the article «ال», which is not a word:
    // a fragment of one or two letters is not the sentence saying something of its own.
    .replace(/\p{L}{1,2}/gu, "");
  return /\p{L}/u.test(rest);
}

/** The boundary a person reads as one sentence. */
const SENTENCE_SPLIT = /(?<=[.!؟?\n])\s+/u;

/**
 * Remove a refusal claim the turn's own facts do not carry.
 *
 * Returns an empty string when the reply has nothing left to send: every sentence was the claim, or the
 * claim sat inside a sentence with other content and cutting it out would leave a fragment. The caller
 * decides what a person reads instead - that is the exit's own failure sentence, not this guard's
 * invention.
 */
export function stripUnsupportedRefusalClaim(reply: string, facts: RefusalFacts | null | undefined): string {
  if (!reply) return reply;
  // Unknown facts are not a denial: with nothing to check the claim against, the reply stands.
  if (!facts) return reply;
  if (refusalHappened(facts)) return reply;
  const sentences = reply.split(SENTENCE_SPLIT).map((part) => part.trim()).filter((part) => part.length > 0);
  if (sentences.length === 0) return reply;
  const kept: string[] = [];
  for (const sentence of sentences) {
    const claims = claimsARefusal(sentence) && !isProtectedFromRefusalClaim(sentence) && attributesRefusalToThisTurn(sentence, facts);
    if (!claims) {
      kept.push(sentence);
      continue;
    }
    // The claim is a clause inside a sentence that says something else too. A reply is not cut open:
    // the whole reply goes to the failure sentence rather than a sentence beginning with «ف».
    if (hasWords(sentence)) return "";
  }
  if (kept.length === sentences.length) return reply;
  if (kept.length === 0) return "";
  return kept.join(" ");
}
