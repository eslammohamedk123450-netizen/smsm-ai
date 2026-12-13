// apps/mobile/src/lib/errors/failure-sentences.ts
//
// What the app is allowed to show for a failed request.
//
// The server sends a code with every failure, and this file turns that code into an Egyptian
// sentence. The server's own error text is never displayed: it can be English, it can be a sentence
// written for a developer, and one day it can be something nobody meant a person to read. A code with
// no entry here falls back to one generic Egyptian sentence, so the person never reads English and
// never reads raw text.
//
// No sentence may name a provider, a model, a quota, a price or a count. The same sentences live in
// `supabase/functions/_shared/turn_failure.ts`, and a test fails if the two ever disagree.

/** The sentence for a failure with no entry of its own. Also the sentence for a broken turn. */
export const GENERIC_FAILURE_SENTENCE = "الطلب ما اتنفذش، ومش هديك جواب مش متأكد منه. تحب أعيد المحاولة؟";

/**
 * The rule behind this table, so nobody collapses it back:
 *
 * Name the real cause only when it truly is the cause, and only when he can act on it. The balance
 * is named in `insufficient_credits` because there his balance really is why the request cannot go
 * through, and the sentence carries no number and no price. It is never named when the failure was
 * our own hold (`credit_reservation_unavailable`, `credit_reservation_rejected`): there the money is
 * not the reason, and pointing at it would send him to top up for nothing.
 *
 * Everything with nothing to distinguish it reads the one sentence instead.
 */
/**
 * Codes that say something true the person can act on, in their own words. Everything else, known or
 * not, reads the generic sentence.
 */
export const FAILURE_SENTENCES: Readonly<Record<string, string>> = {
  // A question that needed a live source and had none: says what she cannot do, refuses to guess, and
  // offers only what is true today. Kept in step with the server's LIVE_SOURCE_ANSWER.
  live_source_unavailable: "مش قادرة أشوف المواعيد الحية دلوقتي، ومش هخترعلك ميعاد. أقدر أقولك المصادر الرسمية اللي تتأكد منها، أو ابعتلي لينك أو جدول وأنا أقراه وألخصهولك.",
  insufficient_credits: "رصيدك مش كافي للطلب ده.",
  credit_reservation_rejected: "حصلت مشكلة وأنا بجهّز الطلب ده، فمش قادر أكمّله دلوقتي. جرّب تاني بعد شوية.",
  credit_reservation_unavailable: "حصلت مشكلة وأنا بجهّز الطلب ده، فمش قادر أكمّله دلوقتي. جرّب تاني بعد شوية.",
  credit_reservation_invalid: "الطلب ده كبير أكتر من إني أنفذه مرة واحدة، قسّمه لأجزاء أصغر وجرّب تاني.",
  legacy_credit_hold_conflict: "الطلب ده بيتنفذ بالفعل.",
  model_restricted: "الاختيار اللي عملته مش متاح دلوقتي، جرّب تختار حاجة تانية أو سيبها على التلقائي.",
  no_eligible_model: "مش قادر أعمل الطلب ده دلوقتي، جرّب تاني بعد شوية.",
  manual_model_unavailable: "الاختيار اللي عملته مش متاح دلوقتي، جرّب تختار حاجة تانية أو سيبها على التلقائي.",
  suly_profile_disabled: "المستوى اللي اخترته مش مفعّل دلوقتي، اختار مستوى تاني.",
  profile_capability_unavailable: "المستوى اللي عندك مش شامل الحاجة دي، اختار مستوى أعلى أو غيّر طلبك.",
  request_in_progress: "الطلب ده بيتنفذ بالفعل.",
  request_already_ended: "الطلب ده خلص خلاص، ابعت طلب جديد.",
  // An account that signed in with Google but was never invited is not a failure of the service: it
  // is a door that has not been opened yet, and the sentence says how it opens.
  admission_required: "الحساب ده لسه محتاج دعوة قبل ما يشتغل. اطلب دعوة من حد جوه سولينا، وأول ما تقبلها هيفتح لك كل حاجة.",
  // The free-launch cap. It names the reset and no number: the number is a setting the owner changes
  // without a rebuild, so a sentence that carried it would go stale the day he changes it.
  daily_quota_exceeded: "وصلت لحد الرسايل المسموح بيها النهاردة. العدّاد بيرجع بعد نص الليل بتوقيت القاهرة.",
  // The same cap, counted apart because a picture costs what fifty messages do not.
  daily_image_quota_exceeded: "وصلت لحد الصور المسموح بيها النهاردة. العدّاد بيرجع بعد نص الليل بتوقيت القاهرة.",
  // A person stopping their own turn is not a failure of the service, so it never reads the sentence
  // and writes no cause row: there is nothing to record about a turn somebody chose to end. It used to
  // be an exception inside the failure path, which is how it ended up one edit away from telling
  // someone the server was under pressure because they pressed stop. It is a code with its own words
  // now, in the same table as the other honest endings.
  client_cancelled: "الطلب اتوقف بناءً على طلبك.",
};

/** The sentence to show for a failure code. Never empty, never English, never the server's text. */
export function failureSentenceFor(code: unknown): string {
  const key = typeof code === "string" ? code.trim() : "";
  return FAILURE_SENTENCES[key] ?? GENERIC_FAILURE_SENTENCE;
}
