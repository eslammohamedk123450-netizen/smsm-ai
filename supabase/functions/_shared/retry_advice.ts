// supabase/functions/_shared/retry_advice.ts
//
// A failure is said once, with its cause, and stops there.
//
// 16 Dec: the benchmark read this sentence on T6, on two builds and two accounts -
//
//   «معلش، حصلت مشكلة وأنا بجهّز الرد، ومفيش رد خرج. جرّب تاني بعد شوية، ولو اتكرر قوللي وأنا أشوفه
//    بطريقة تانية.»
//
// The first half was true: no reply came out. The second half was advice to try again, and advice to
// try again is a promise that the retry will work. It did not work: the cause was ours, nothing had
// changed between the attempts, and the same sentence came back. A person who reads it twice learns
// that the sentence carries no information, which is worse than a sentence that only says what broke.
//
// So the tail goes. What stays is the cause, plus any clause that tells him something he can act on -
// a different file, a permission to check. Those are the way forward, not advice to retry.

/**
 * The retry advice itself: «جرّب تاني بعد شوية».
 *
 * It stops at the advice and takes nothing after it. An escalation that follows («ولو اتكرر قوللي
 * وأنا أشوفه بطريقة تانية») is a path he can take and it stays; so does an alternative after «أو».
 * The six sentences where that matters are written by hand - this rule is the net under them, not
 * the way they are written.
 */
const RETRY_ADVICE =
  /\s*[،,]?\s*جرّب\s*تاني(?:\s*بعد\s*شوية)?(?=\s*[.؟!،,]|\s*أو\s|\s*$)/u;

/** Whether a sentence carries retry advice. */
export function hasRetryAdvice(text: string): boolean {
  return RETRY_ADVICE.test(String(text ?? ""));
}

/**
 * The same sentence without the retry advice.
 *
 * An alternative after «أو» is kept, because it is the one thing he can do differently: «جرّب تاني بعد
 * شوية أو ابعت صورة تانية» keeps «ابعت صورة تانية» and loses the advice. Punctuation is repaired so
 * the sentence still reads as one.
 */
export function stripRetryAdvice(text: string): string {
  const source = String(text ?? "");
  const match = RETRY_ADVICE.exec(source);
  if (!match || typeof match.index !== "number") return source;
  const before = source.slice(0, match.index);
  let after = source.slice(match.index + match[0].length);
  // The alternative is the way forward; the advice is not.
  after = after.replace(/^\s*[،,]?\s*أو\s+/u, "");
  let head = before.replace(/[\s،,]+$/u, "");
  const tail = after.replace(/^\s*[،,]+\s*/u, " ").trimStart();
  let out: string;
  if (!tail) out = head;
  else if (/[.؟!]$/u.test(head)) out = `${head} ${tail}`;
  else out = `${head} ${tail}`;
  out = out
    .replace(/[ \t]{2,}/gu, " ")
    // Punctuation left at the seam: the head already ends in a full stop and the tail begins with
    // one, which is how «وما اتنفذش..» and «فما عملتش حاجة..» were produced.
    .replace(/^[\s.،,]+/u, "")
    // Order matters: the whitespace before punctuation has to go first, or a head ending in a full
    // stop and a tail that is one arrive as ". ." and the double-dot rule never sees them together.
    .replace(/\s+([.؟!])/gu, "$1")
    .replace(/\.{2,}/gu, ".")
    .trim();
  if (out && !/[.؟!]$/u.test(out)) out = `${out}.`;
  return out;
}
