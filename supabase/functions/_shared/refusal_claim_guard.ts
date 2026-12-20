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
 * Take the unsupported claim out, and keep the honest half.
 *
 * Measured 19 Dec, the sentence that carried the false claim also carried the true one: «مقدرتش أجيب
 * السعر دلوقتي – البحث اترفض في اللفة دي، ومش هقولك رقم من عندي.» Replacing the clause would have
 * written a sentence about the turn's machinery into the person's reply, and the person does not know
 * what a turn or a refusal is: the false clause is removed and the words around it stay exactly as the
 * model wrote them.
 *
 * Returns an empty string when nothing honest is left. The caller decides what a person reads instead,
 * because that is the exit's own sentence and not this guard's invention.
 */
export function stripUnsupportedRefusalClaim(reply: string, facts: RefusalFacts | null | undefined): string {
  if (!reply) return reply;
  // Unknown facts are not a denial: with nothing to check the claim against, the reply stands.
  if (!facts) return reply;
  if (refusalHappened(facts)) return reply;
  const parts = reply.split(CLAUSE_SPLIT);
  // Even indices are clause text, odd ones are the separator that followed them.
  const clauses: Array<{ text: string; after: string }> = [];
  for (let index = 0; index < parts.length; index += 2) {
    clauses.push({ text: parts[index] ?? "", after: parts[index + 1] ?? "" });
  }
  let changed = false;
  const kept = clauses.filter((clause) => {
    const claims = claimsARefusal(clause.text);
    if (claims) changed = true;
    return !claims;
  });
  if (!changed) return reply;
  // One separator between the words that are left: a comma where the claim used to sit, a full stop
  // where the reply already ended a sentence, and nothing after the last word.
  let out = "";
  kept.forEach((clause, index) => {
    const text = clause.text.trim();
    if (!text) return;
    const last = index === kept.length - 1;
    const separator = last
      ? ""
      : /^[.!؟?]$/u.test(clause.after.trim())
      ? `${clause.after.trim()} `
      : clause.after.includes("\n")
      ? "\n"
      : "، ";
    out += text + separator;
  });
  return out.trim();
}
