/**
 * A reply may not say something was refused when nothing was.
 *
 * Measured 19 Dec on two turns (agent_workspace_steps 12:33:55Z and 14:22:17Z): the planner answered
 * «مقدرتش أجيب السعر دلوقتي – البحث اترفض في اللفة دي» and nothing had been refused. The step row says
 * `refused: []` and `door_calls: 0`, the planner's own prompt listed web.search with its argument
 * schema, and a rule above the list said a listed tool that covers the request is a call and not a
 * refusal. The conversation held one message, the question, and no tool result at all. So the sentence
 * was the model's own, with nothing in its context behind it.
 *
 * A sentence about a refusal is a claim about the system, and it is the kind the person cannot check:
 * he reads "the search was refused" and believes a capability was tried and turned him down. When the
 * turn's own facts say nothing was refused, that clause goes and a clause about what is true takes its
 * place. Facts that are unknown are not facts that say no: a caller that cannot say what happened
 * passes null and the guard leaves the reply alone.
 *
 * The unit is the clause, not the sentence. The live sentence was one sentence carrying two things -
 * "I could not get the price" and "the search was refused" - and replacing the sentence would have
 * taken the honest half with the false one.
 */

export type RefusalFacts = {
  /** The families the door refused this turn, by name. Empty when nothing was refused. */
  readonly refused: readonly string[];
  /** Tool calls this turn that ran and came back as an error. */
  readonly toolErrors: number;
};

/** What the person reads instead, when the reply claimed a refusal that the turn's facts do not carry. */
export const REFUSAL_NOT_HAPPENED_AR = "مفيش حاجة اترفضت في اللفة دي.";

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
const REFUSAL_WORD = /(?:ا?ترفض|مرفوض|اتمنع|متحجب|اتحجب)/u;
/** What was refused, in the words a reply uses for a search or a tool. */
const REFUSED_SUBJECT = /(?:بحث|أداة|اداة|الأدوات|الادوات|الطلب|الخدمة|الخدمه|المصدر|النتيجة|النتيجه|الويب|الإنترنت|الانترنت)/u;

/** Whether this clause claims a search or a tool was refused. */
export function claimsARefusal(clause: string): boolean {
  return REFUSAL_WORD.test(clause) && REFUSED_SUBJECT.test(clause);
}

/** The separators a clause ends at, kept so the reply around it is rebuilt exactly. */
const CLAUSE_SPLIT = /([.!؟?\n،؛]|\s+[–—]\s+)/u;

/**
 * Replace a refusal claim the turn's facts do not support.
 *
 * The first claiming clause becomes the true one; any later claiming clause is dropped, because a
 * reply that repeats one false claim three ways is still one false claim. Every other clause is kept
 * as it was, separators included: this guard changes a clause, never the answer around it.
 */
export function stripUnsupportedRefusalClaim(reply: string, facts: RefusalFacts | null | undefined): string {
  if (!reply) return reply;
  // Unknown facts are not a denial: with nothing to check the claim against, the reply stands.
  if (!facts) return reply;
  if (refusalHappened(facts)) return reply;
  const parts = reply.split(CLAUSE_SPLIT);
  let replaced = false;
  let changed = false;
  for (let index = 0; index < parts.length; index += 1) {
    // Even indices are clause text, odd ones are the separator that followed them.
    if (index % 2 === 1) continue;
    if (!claimsARefusal(parts[index])) continue;
    changed = true;
    if (replaced) {
      parts[index] = "";
      continue;
    }
    parts[index] = REFUSAL_NOT_HAPPENED_AR;
    replaced = true;
    // The replacement is a whole sentence, so the comma that used to join the clause to the next one
    // is a full stop followed by a comma. The rest of the reply still follows, one space later.
    const next = parts[index + 1];
    if (next === "،" || next === "؛") parts[index + 1] = " ";
  }
  if (!changed) return reply;
  // A dropped clause takes its separator with it, so the reply does not keep a dangling comma.
  return parts
    .filter((part, index) => !(index % 2 === 1 && (parts[index - 1] ?? "").length === 0))
    .join("")
    .replace(/\s{2,}/g, " ")
    .trim();
}
