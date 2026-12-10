/**
 * What a person is allowed to read when something fails.
 *
 * Error text from the database, the edge functions or the browser can carry hostnames, table and
 * key names, HTTP statuses and provider wording. None of that belongs on a screen: the person is
 * using Solina, not our infrastructure. This turns a failure into one plain sentence that says what
 * happened and what to do next, and it scrubs anything that still looks like infrastructure out of
 * text that is otherwise human.
 */

import { GENERIC_FAILURE_SENTENCE } from "./failure-sentences";
import { reportClientFailure, type ClientFailureCode, type ClientSurface } from "./report-client-failure";

/** Hosts, URLs and token-shaped strings that must never reach a screen. */
const INFRASTRUCTURE = [
  /https?:\/\/[^\s)\]>"']+/giu, // any raw URL
  /\b[a-z0-9-]+\.supabase\.(co|in)\b/giu, // the database host
  /\bsupabase\b/giu, // the provider's name
  /\b(pgrst|postgrest|gotrue|storage\/v1|functions\/v1|edge function|anon key|service_role)\b/giu,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/gu, // a JWT
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/giu, // a bare record id
];

function scrub(text: string): string {
  let out = text;
  for (const pattern of INFRASTRUCTURE) out = out.replace(pattern, " ");
  return out.replace(/\s{2,}/gu, " ").trim();
}

/** Technical shapes that mean "the sentence has to be ours, not the provider's". */
const TECHNICAL = /permission denied|row-level security|violates|does not exist|schema cache|relation "|column "|duplicate key|JWT|HTTP \d{3}|ECONN|fetch failed|Failed to fetch|network request failed|timed out|timeout|TypeError|undefined is not|non-2xx|status code|PGRST/i;

/** Which kind of failure produced the sentence, for the cause row. The app can tell these apart even
 * when the person is told the same one line for all of them. */
function failureCodeFor(message: string): ClientFailureCode {
  if (/HTTP 5\d\d/i.test(message)) return "http_5xx";
  if (/timed out|timeout/i.test(message)) return "timeout";
  if (/fetch failed|failed to fetch|network|offline|ECONN/i.test(message)) return "offline";
  return "unknown_code";
}

/**
 * `surface` is passed by the screens, never guessed: it is the only thing the report adds that the
 * server cannot infer, and a wrong surface is a wrong answer to "where did this happen".
 */
export function humanMessage(cause: unknown, isArabic = true, fallback?: string, surface?: ClientSurface): string {
  const raw = cause instanceof Error ? cause.message : typeof cause === "string" ? cause : "";
  const message = raw.trim();
  const generic = fallback?.trim() || (isArabic ? "حصلت مشكلة وماحصلش الحفظ. جرّب تاني." : "Something went wrong and nothing was saved. Try again.");

  const auth = /jwt|session|authentication required|سجّل الدخول|401/i.test(message);
  const offline = /fetch failed|failed to fetch|network|offline|ECONN|timed out|timeout|HTTP 5\d\d/i.test(message);
  const denied = /permission denied|row-level security|violates|42501|403/i.test(message);
  const missing = /does not exist|schema cache|relation "|column "|404/i.test(message);

  if (auth) {
    return isArabic
      ? "جلسة الدخول انتهت. سجّل الدخول تاني وجرّب من جديد."
      : "Your session ended. Sign in again and try once more.";
  }
  if (offline) {
    // The one sentence is shown here, so the cause is written here, at the same moment and from the
    // same decision: a report that is a separate code path from the sentence drifts away from it.
    if (surface) reportClientFailure({ code: failureCodeFor(message), surface });
    // Never "check your connection": the person did nothing wrong, and we cannot see their network.
    return isArabic ? GENERIC_FAILURE_SENTENCE : "The service is under pressure right now. Try again in a moment.";
  }
  if (denied) {
    return isArabic
      ? "الحساب مش مسموح له بالخطوة دي. جرّب تاني، ولو اتكررت كلّم الدعم."
      : "This account is not allowed to do that. Try again, and contact support if it keeps happening.";
  }
  if (missing) {
    return isArabic
      ? "البيانات المطلوبة مش موجودة على السيرفر. جرّب تحدّث الصفحة، ولو المشكلة فضلت كلّم الدعم."
      : "The data this needs is not on the server. Refresh the page, and contact support if it continues.";
  }
  // Anything still technical, or that was only readable because it was infrastructure, becomes ours.
  if (!message || TECHNICAL.test(message) || scrub(message) !== message) return generic;

  return message;
}

/** Text from a server reply, made safe to display: infrastructure removed, the rest kept. */
export function scrubInfrastructure(text: string): string {
  return scrub(text);
}

/**
 * The same function with the surface already filled in, so a screen says which part of the app it is
 * once, at the top of the file, instead of at every call site. Everything else is unchanged.
 */
export function surfaceHumanMessage(surface: ClientSurface) {
  return (cause: unknown, isArabic = true, fallback?: string): string =>
    humanMessage(cause, isArabic, fallback, surface);
}
