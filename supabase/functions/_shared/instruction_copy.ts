// supabase/functions/_shared/instruction_copy.ts
//
// A rule is a description of behaviour, not the words to say.
//
// Measured on the live door on 17 Dec: asked to summarise a file, the reply ended with «متقوليش إنك مش
// قادرة، قولي إنك مش قادرة تفتحيه دلوقتي، واعرضي إنه يكتبلك التفاصيل.» That sentence is not in the
// tree: it is the model repeating the instruction it was given - PART_SYSTEM says «ومتقوليش إنك مش
// قادرة تفتحه» and INTERNALS_RULE says «قولي إنك ما قدرتيش، واعرضي أقرب حاجة تقدر تعملها». A rule
// written as the sentence to say hands the model the words, and the model uses them.
//
// The durable fix is in the rules themselves, and it is being made rule by rule. This is the net under
// it, and it is deliberately narrow: a line of the reply that appears verbatim in a prompt from this
// turn is a line that came from the prompt, not from her. Verbatim means verbatim - no similarity, no
// word hunting, no score. A paraphrase is left alone, because catching paraphrases is how a guard starts
// editing true sentences.

/** Short fragments are not evidence: «قولي إنك» appears in ordinary speech. */
const MIN_COPIED_CHARS = 12;

/** Trim and collapse the spaces inside, so a wrapped line still matches its source. */
function flat(value: string): string {
  return String(value ?? "").replace(/\s+/gu, " ").trim();
}

/**
 * The reply with any line copied verbatim out of the prompt taken out.
 *
 * Both directions are checked, because either can be the copy: a whole reply line that sits inside a
 * prompt, and a prompt clause that sits inside a reply line. Only the lines that carry a copy go; the
 * rest of the answer is untouched.
 */
export function stripCopiedInstruction(
  text: string,
  promptTexts: readonly string[],
): { text: string; copied: string[] } {
  const reply = String(text ?? "");
  if (!reply.trim()) return { text: reply, copied: [] };
  const prompts = promptTexts.map(flat).filter((prompt) => prompt.length > 0);
  if (prompts.length === 0) return { text: reply, copied: [] };

  // Every clause of every prompt, long enough to be evidence of a copy.
  const clauses = new Set<string>();
  for (const prompt of prompts) {
    for (const piece of prompt.split(/[\n.؟!:؛»«]+/u)) {
      const clause = flat(piece);
      if (clause.length >= MIN_COPIED_CHARS) clauses.add(clause);
    }
  }

  const copied: string[] = [];
  const kept: string[] = [];
  for (const line of reply.split("\n")) {
    const trimmed = flat(line);
    if (trimmed.length >= MIN_COPIED_CHARS) {
      const inPrompt = prompts.some((prompt) => prompt.includes(trimmed));
      const holdsClause = [...clauses].some((clause) => trimmed.includes(clause));
      if (inPrompt || holdsClause) {
        copied.push(trimmed.slice(0, 200));
        continue;
      }
    }
    kept.push(line);
  }
  if (copied.length === 0) return { text: reply, copied };
  return { text: kept.join("\n").replace(/\n{3,}/gu, "\n\n").trim(), copied };
}
