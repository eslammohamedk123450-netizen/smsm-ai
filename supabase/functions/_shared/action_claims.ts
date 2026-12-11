/**
 * A reply must not say she did something no tool did.
 *
 * Plain chat has no tools at all, so a request phrased in words the router does not read as work lands
 * there and the model can answer as if it had sent, booked or connected something. That is the worst
 * failure this assistant can produce: someone asks her to send a message and she says she sent it.
 * This check runs on the reply itself, after the model, and only when no tool ran in the turn - so a
 * claim a real tool backs is never touched.
 */

/** The actions that cannot happen without a tool. Reading is deliberately absent: it is covered by
 *  the same rule only when a tool did not run, and a plain read claim is handled by the words below. */
const CLAIM_PATTERNS: RegExp[] = [
  // Sending.
  /(?:^|[\s،.:؛])(?:أنا\s+)?(?:بعت|بعتّه|بعتها|بعتلك|أرسلت|ارسلت|أرسلته|أرسلتها|هبعتلك|هبعت)(?=[\s،.:؛]|$)/u,
  /(?:تم\s+(?:ال)?(?:إرسال|ارسال)|اتبعتها|اتبعت)(?=[\s،.:؛]|$)/u,
  // Booking, scheduling, connecting, creating, running.
  /(?:^|[\s،.:؛])(?:أنا\s+)?(?:حجزت|حجزتلك|ربطت|ربطته|ربطتها|جدولت|أنشأت|انشأت|نفّذت|نفذت|شغّلت|شغلت)(?=[\s،.:؛]|$)/u,
  /(?:تم\s+(?:ال)?(?:حجز|ربط|إنشاء|انشاء|تنفيذ|جدولة))(?=[\s،.:؛]|$)/u,
  // English, with an object so ordinary talk is not caught.
  /\b(?:I(?:'ve|\s+have)?\s+(?:sent|booked|scheduled|connected|created|ran))\b/iu,
];

export interface UnrunClaim {
  /** The phrase that claimed an action, for the record. */
  phrase: string;
}

/** The claim in this reply, or null when it makes none. */
export function findUnrunActionClaim(text: string): UnrunClaim | null {
  const value = text.normalize("NFKC");
  for (const pattern of CLAIM_PATTERNS) {
    const match = pattern.exec(value);
    if (match) return { phrase: match[0].trim() };
  }
  return null;
}

/** What the person reads instead: no claim, the truth, and what is possible. */
export function unrunActionReply(): string {
  return "مش هقولك إني عملت حاجة وأنا ما نفّذتهاش. الحاجة دي محتاجة خطوة مش متاحة هنا دلوقتي، فمفيش حاجة اتعملت فعلاً. لو تحب، قول لي التفاصيل وأنا أجهّزها لك بشكل تقدر تنفّذه بنفسك.";
}
