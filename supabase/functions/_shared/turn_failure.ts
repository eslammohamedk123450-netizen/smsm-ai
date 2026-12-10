// supabase/functions/_shared/turn_failure.ts
//
// One sentence for every failure, and a row for every sentence.
//
// The person reads one calm line: the service is under pressure, try again in a moment. It names no
// step, no provider, no model, no quota, no code and no count; it promises no time and no fix, and
// it never blames the person's connection. The cause is written down instead, so the sentence is
// always answerable afterwards: a failure that shows the sentence and leaves no cause is a defect.
//
// Not every refusal is a failure. A plan limit, a permission refusal, a request that is already
// running, and an honest "I could not check the live sources" answer all tell the person something
// true that they can act on, so they keep their own words. KEPT_CODES lists them, so a reader can
// see the line was drawn on purpose rather than by omission.

/** The one sentence a person reads when anything fails inside a turn. */
export const PRESSURE_ANSWER = "في ضغط على الخدمة دلوقتي، جرّب تاني بعد شوية.";

/**
 * The failures that show the sentence. Each one is a failure of the turn itself: nothing the person
 * did or chose, and nothing they could act on if we named it.
 */
export const PRESSURE_CODES: ReadonlySet<string> = new Set([
  "model_catalog_unavailable",
  "model_health_unavailable",
  "suly_profile_unavailable",
  "profile_context_unavailable",
  "chat_route_unavailable",
  "request_claim_unavailable",
  "model_no_response",
  "planner_failed",
  "unknown_tool",
  "agent_incomplete",
  "review_rejected",
  "stream_error",
  "stream_finalize_error",
  "stream_incomplete",
  "model_timeout",
  "staged_turn_error",
  "unhandled_router_error",
  "chat_provider_unavailable",
  "all_workers_failed",
]);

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
 * The refusals that keep their own words, and the words. Each one says something true the person can
 * act on: a balance that cannot cover the request, a pick that is not available, a request that is
 * already running, a level that does not include the capability, a request that is too big for one
 * go. None of them names a provider, a quota, a price or a count.
 *
 * The app carries the same sentences in `apps/mobile/src/lib/errors/failure-sentences.ts`, and a test
 * fails if the two ever disagree.
 */
export const OWNED_SENTENCES: Readonly<Record<string, string>> = {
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
};

/** The codes that speak for themselves instead of showing the one sentence. */
export const OWNED_CODES: ReadonlySet<string> = new Set(Object.keys(OWNED_SENTENCES));

/** True when this failure shows the sentence instead of its own words. */
export function showsPressure(code: string | null | undefined): boolean {
  const clean = String(code ?? "").trim();
  if (!clean) return false;
  // A code with no mapping falls back to the one sentence, never to English and never to raw text.
  return !OWNED_CODES.has(clean);
}

/** The sentence a code speaks in its own words, when it has one. */
export function ownedSentence(code: string | null | undefined): string | null {
  return OWNED_SENTENCES[String(code ?? "").trim()] ?? null;
}

/**
 * The sentence for a failure code, the way the app picks it: its own words when it has them, the one
 * sentence otherwise. Every server surface that answers a person uses this, so the bot and the app
 * cannot say two different things about the same failure.
 */
export function sentenceForCode(code: string | null | undefined): string {
  return ownedSentence(code) ?? PRESSURE_ANSWER;
}

/**
 * The body of a failure response: the sentence a person reads, and the code that chose it.
 *
 * Every refusal that leaves the router carries these two fields and nothing else a person could
 * read. A client that passes the body through unchanged still shows Arabic, and a client that maps
 * the code shows the same sentence the server would have written, so the two can never disagree.
 * The cause belongs in the log and in the cause row, never in this body.
 */
export function failureBody(code: string | null | undefined): { error: string; code: string } {
  const clean = String(code ?? "").trim();
  return { error: sentenceForCode(clean), code: clean };
}

export interface TurnFailure {
  /** The client's request id, the same one the request row carries. */
  requestId: string | null;
  /** The stage that failed: understand, plan, act, verify, report, serve, stream. */
  step: string;
  /** The model that was serving, when one was. */
  modelIdentifier?: string | null;
  /** The failure as the system names it, for whoever reads the log. */
  reason: string;
  /** What the error itself said, redacted and cut. */
  detail?: string | null;
  /** The first part of whatever the model actually returned, redacted and cut. */
  rawExcerpt?: string | null;
}

const MAX_DETAIL = 300;
const MAX_RAW = 400;

/**
 * What may be written to a log column: never a credential, never a link the person was given. The
 * same redaction the request log already uses, so a cause row cannot become a leak.
 */
export function redactForLog(value: unknown, maxLength: number): string | null {
  const text = String(value ?? "");
  if (!text.trim()) return null;
  return text
    .replace(/Bearer\s+[^\s,;]+/gi, "Bearer [redacted]")
    .replace(/(api[_ -]?key|token|secret|password|passwd)\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]")
    .replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|sb_[A-Za-z0-9_-]{20,})\b/g, "[credential-redacted]")
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[url-redacted]")
    .slice(0, maxLength);
}

/**
 * The row written whenever the sentence is shown: enough to identify the cause without reproducing it.
 *
 * The keys are the table's own column names, `reason` and `detail`. They were `error_summary` and
 * `error_detail`, which the table does not have, so every insert was rejected for a missing NOT NULL
 * `reason` and nothing but a console line said so: the table stayed empty while every withheld turn
 * in the product believed it had left a cause behind. The test below reads the migration and fails if
 * this object and the table ever disagree again.
 */
export function turnFailureRow(input: TurnFailure): {
  request_id: string | null;
  step: string;
  model_identifier: string | null;
  reason: string;
  detail: string | null;
  raw_excerpt: string | null;
} {
  return {
    request_id: input.requestId ? String(input.requestId).slice(0, 120) : null,
    step: String(input.step || "turn").slice(0, 40),
    model_identifier: input.modelIdentifier ? String(input.modelIdentifier).slice(0, 200) : null,
    reason: String(input.reason || "unknown").slice(0, 100),
    detail: redactForLog(input.detail, MAX_DETAIL),
    raw_excerpt: redactForLog(input.rawExcerpt, MAX_RAW),
  };
}
