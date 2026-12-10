// What the banner says when a retry after a failed stream also fails.
//
// The retry re-throws whatever killed the stream. Most of the time that is one of our own sentences,
// because the transport turns a server code into one before it throws. But a rejected fetch or a
// thrown browser error carries its own English text, and the banner used to print it after an Arabic
// prefix: an English fragment from the platform, in an app that speaks Egyptian Arabic, about
// machinery he cannot act on. So the reason is kept only when it is one of ours, and anything else
// falls back to the plain sentence.
import { FAILURE_SENTENCES, GENERIC_FAILURE_SENTENCE } from "../../lib/errors/failure-sentences";

const OUR_SENTENCES = new Set<string>([...Object.values(FAILURE_SENTENCES), GENERIC_FAILURE_SENTENCE]);

export function retryFailureNotice(reason: string, isArabic: boolean): string {
  const clean = reason.trim();
  const ours = clean.length > 0 && OUR_SENTENCES.has(clean);
  if (isArabic) {
    return ours
      ? `تعذر إكمال الرد بعد إعادة المحاولة: ${clean}`
      : "تعذر إكمال الرد بعد إعادة المحاولة. يمكنك المحاولة مرة أخرى.";
  }
  return ours
    ? `The response still failed after retry: ${clean}`
    : "The response could not be completed after retry. You can try again.";
}
