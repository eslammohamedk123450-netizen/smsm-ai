// supabase/functions/_shared/reminder_claim.ts
//
// A reply that says a reminder was set, when no task row exists, is the worst sentence she can say:
// he stops waiting for something that was never queued and only finds out when the time passes.
// Measured on 16 Dec: «هعملك تذكير تشرب مياه بعد دقيقتين» and «حاضر، هنبّهك تروح تنام بعد ١٥ دقيقة»
// both went out with zero task.create steps in the turn, and «التذكير اتعمل» went out on a turn where
// the step had run for a different sentence.
//
// The rule is narrow on purpose: it fires on an ASSERTION that a reminder was or will be set, and
// nothing else. A mention («مفيش أداة تذكير»), an offer («تحب أعملك تذكير؟»), or his own words
// echoed back («فكريني بعد دقيقتين») all pass untouched, because mangling an ordinary sentence costs
// more trust than the bug this catches.

const ASSERTIONS: RegExp[] = [
  // future, first person: "I will make you a reminder"
  /هعمل(?:ك|لك)\s*(?:تذكير|تنبيه)/u,
  /هفكر(?:ك|ك\b)/u,
  /هفكّرك/u,
  /هذكر(?:ك|ك\b)/u,
  /هذكّرك/u,
  /هنبّهك|هنبهك/u,
  /هوصلّ?ك\s*(?:تذكير|تنبيه)/u,
  /هيبعتلك\s*(?:تذكير|تنبيه)/u,
  // past, asserted: "the reminder was set"
  /(?:التذكير|التنبيه)\s*اتعمل/u,
  /اتعمل\s*(?:تذكير|تنبيه)/u,
  /(?:ظبطت|ضبطت)\s*(?:لك\s*)?(?:تذكير|التذكير|تنبيه|التنبيه)/u,
  /(?:التذكير|التنبيه)\s*اتظبط|(?:التذكير|التنبيه)\s*اتضبط/u,
  /سجلت\s*(?:لك\s*)?(?:تذكير|التذكير|تنبيه|التنبيه)/u,
  /(?:تذكير|تنبيه)\s*(?:هيوصلك|هييجيلك|واصل|تم)/u,
];

/** Words that turn a sentence into a denial or an offer rather than a claim. */
const NOT_A_CLAIM = /مش\s*(?:قادر|قادرة|هقدر|عرفت|مقدر|متأكد|متأكدة|متاكد)|مقدرت|مفيش|مش\s*متاح|مش\s*متسجل|مش\s*موجود|تحب|أعملك|اعملك|أظبطلك|اظبطلك|أفكرك|افكرك/u;

export type ReminderStep = { tool: string; status: string };

/** True when the reply asserts a reminder without a completed task.create step behind it. */
export function reminderClaimWithoutStep(text: string, steps: readonly ReminderStep[]): boolean {
  const said = String(text ?? "").trim();
  if (!said) return false;
  if (NOT_A_CLAIM.test(said)) return false;
  if (!ASSERTIONS.some((pattern) => pattern.test(said))) return false;
  return !steps.some((step) => step.tool === "task.create" && step.status === "ok");
}

/** What she says instead. A refusal he can act on, in her own voice, with no promise in it. */
export const REMINDER_NOT_SET_SENTENCE =
  "معلش، مقدرتش أظبط التذكير، ومش عايزة أقولك إنه اتعمل وهو مش متسجل عندي.";
