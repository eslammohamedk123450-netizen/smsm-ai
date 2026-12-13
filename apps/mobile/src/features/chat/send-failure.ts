// What the banner says when a send fails.
//
// Row 39 of the failure matrix says offline shows "the message could not be sent" in his words. It
// did not: the screen printed `cause.message` whenever the failure was an Error, and a rejected fetch
// is always one, so an offline send showed "TypeError: Failed to fetch" in an app that speaks
// Egyptian Arabic. The Arabic sentence only ran when the thrown value was not an Error, which is the
// rare case. The reason is kept only when it is one of our own sentences, exactly as the retry banner
// already does.
import { FAILURE_SENTENCES, GENERIC_FAILURE_SENTENCE } from "../../lib/errors/failure-sentences";

const OUR_SENTENCES = new Set<string>([...Object.values(FAILURE_SENTENCES), GENERIC_FAILURE_SENTENCE]);

export function sendFailureNotice(reason: string, isArabic: boolean): string {
  const clean = reason.trim();
  const ours = clean.length > 0 && OUR_SENTENCES.has(clean);
  if (isArabic) {
    return ours ? `تعذر إرسال الرسالة: ${clean}` : "تعذر إرسال الرسالة. تحقق من الاتصال وحاول مجددًا.";
  }
  return ours ? `The message could not be sent: ${clean}` : "Could not send the message. Check your connection and try again.";
}

/**
 * The same guard for every other banner on the screen. A thrown Error's message is not a sentence for
 * a person: it is the platform's English, or a server string written for a developer. It is kept only
 * when it is one of our own sentences; otherwise the caller's own sentence is shown.
 */
export function noticeFor(cause: unknown, isArabic: boolean, fallback: { ar: string; en: string }): string {
  const reason = cause instanceof Error ? cause.message : typeof cause === "string" ? cause : "";
  const clean = reason.trim();
  if (clean.length > 0 && OUR_SENTENCES.has(clean)) return clean;
  return isArabic ? fallback.ar : fallback.en;
}
