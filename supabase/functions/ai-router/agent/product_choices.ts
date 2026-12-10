// supabase/functions/ai-router/agent/product_choices.ts
//
// The choices a "what am I looking for?" question offers.
//
// The owner's rule: when he does not know what he is looking for, the agent produces the candidates
// and he picks. So the question has to name things he actually works on, in his words, taken from the
// profile context the turn already carries. The labels are his, not ours: ستوديو الفيديو، التطبيق،
// الموقع. A context that says nothing about his work yields no labels, and the caller falls back to
// the open question.

/** Work signals, in his words and in English. */
const STUDIO = /(?:ستوديو|استوديو|studio|مونتاج|montage|فيديو|video)/iu;
const APP = /(?:تطبيق|تطبيقات|\bapps?\b|\bapk\b|أندرويد|android|رفيق|rafeeq)/iu;
const SITE = /(?:موقع|مواقع|\bsites?\b|website|صفحة الشركة|suly\.cloud|سولي|suly)/iu;

/** At most four labels, in the owner's words, from the profile context of this turn. */
export function productChoices(context: string, max = 4): string[] {
  const text = (context ?? "").normalize("NFKC");
  if (text.trim().length === 0) return [];
  const choices: string[] = [];
  if (STUDIO.test(text)) choices.push("ستوديو الفيديو");
  if (APP.test(text)) choices.push("التطبيق");
  if (SITE.test(text)) choices.push("الموقع");
  return choices.slice(0, Math.max(0, max));
}
