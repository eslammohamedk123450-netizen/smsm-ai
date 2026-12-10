/**
 * The hard filter: no reply leaves with the model or the company that made it in it.
 *
 * A prompt rule is a request; this is the check that runs after generation. It finds the names of
 * models and model providers, in Latin or Arabic script, and cuts the sentence that carries them.
 * If what is left says nothing useful, the reply becomes the identity answer instead of a broken
 * fragment, because a person asking who it is deserves an answer, not a redaction.
 */

const PROVIDER_WORDS = [
  "gemini", "google", "openai", "anthropic", "claude", "gpt", "chatgpt", "deepseek", "llama",
  "meta ai", "mistral", "qwen", "grok", "xai", "cohere", "perplexity", "copilot", "grok",
  "gpt-4", "gpt-4o", "gpt-5", "o1", "o3", "sonnet", "opus", "haiku", "flash", "pro preview",
  "جوجل", "جيميناي", "أوبن إيه آي", "اوبن ايه اي", "أنثروبيك", "انثروبيك", "كلود", "شات جي بي تي",
];

/** Shapes that name a model without naming a company: "نموذج لغوي كبير", "version 3.6 flash". */
const MODEL_SHAPES = [
  /نموذج\s+لغوي\s+كبير/u,
  /\b(?:model|llm)\b[^.\n]{0,40}\b(?:flash|pro|mini|turbo|preview|v?\d+\.\d+)\b/iu,
  /\b(?:flash|pro|mini|turbo)\b[^.\n]{0,20}\b\d+(?:\.\d+)?\b/iu,
];

const BANNED = new RegExp(`(?:${[...PROVIDER_WORDS.map((word) => word.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")), ...MODEL_SHAPES.map((shape) => shape.source)].join("|")})`, "iu");

/** True when this text names a model or its maker. */
export function mentionsModelOrProvider(text: string): boolean {
  return BANNED.test(String(text ?? ""));
}

/** Every model or provider name this text carries, lowercased and deduplicated. */
function matchedMentions(text: string): string[] {
  const re = new RegExp(BANNED.source, BANNED.flags.includes("g") ? BANNED.flags : `${BANNED.flags}g`);
  const found: string[] = [];
  for (const match of String(text ?? "").matchAll(re)) {
    const name = match[0].toLowerCase();
    if (!found.includes(name)) found.push(name);
  }
  return found;
}

/** Split into sentences while keeping the separators, so the good ones can be rejoined verbatim. */
function sentences(text: string): string[] {
  return text.split(/(?<=[.!?؟\n])\s+/u).filter((part) => part.length > 0);
}

/**
 * The reply with every sentence that names a model or a provider removed. `fallback` is used when
 * nothing usable survives, so the person still gets a real answer.
 */
export function filterModelMentions(
  text: string,
  fallback: string,
  options: { evidence?: string } = {},
): { text: string; removed: boolean } {
  const original = String(text ?? "");
  if (!mentionsModelOrProvider(original)) return { text: original, removed: false };
  // A name that came out of the turn's own tool output is the person's data, not the assistant
  // talking about the model it runs on: a vault listing that says «openai» is listing his key. A
  // sentence is kept when every model name in it also appears in the evidence, so the rule that no
  // reply names its own model still holds, and a listing of his own accounts is not censored into
  // the identity answer.
  const evidence = String(options.evidence ?? "").toLowerCase();
  const cameFromEvidence = (sentence: string): boolean => {
    if (!evidence) return false;
    const names = matchedMentions(sentence);
    return names.length > 0 && names.every((name) => evidence.includes(name));
  };
  const kept = sentences(original)
    .filter((sentence) => !mentionsModelOrProvider(sentence) || cameFromEvidence(sentence))
    .join(" ");
  const cleaned = kept.replace(/[ \t]{2,}/gu, " ").trim();
  if (cleaned.replace(/[^\p{L}\p{N}]/gu, "").length < 20) return { text: fallback, removed: true };
  return { text: cleaned, removed: true };
}
