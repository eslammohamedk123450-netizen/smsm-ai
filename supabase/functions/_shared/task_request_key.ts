// supabase/functions/_shared/task_request_key.ts
//
// The identity of one reminder request: the message it came in, and which reminder inside it.
//
// Keyed on the message id alone, two reminders in one message collapse: «فكرني أشرب مياه الساعة ١٠
// وفكرني أذاكر الساعة ١٢» is one message, the second create hits the unique index, gets the FIRST row
// back, answers ok - and the confirmation is written from that returned row, so he is told about the
// first reminder and the second never exists. Nothing compared the returned row to what was asked.
//
// So the key names the reminder too: the message id, then a short stable hash of the title and the
// time it was asked for. A repeat of the same reminder collapses; a different reminder in the same
// message goes through; a redelivered update of the same message collapses the same way, because both
// halves are read from what he said rather than from anything that changes between attempts.
//
// This is a fact about the request, not a guess about the words: the two inputs are the row's own
// fields, and the same pair always gives the same key.

/** FNV-1a, 32 bits, in base 36. Short, stable across processes, and no crypto import on a hot path. */
function shortHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

/**
 * The key for one reminder inside one message.
 *
 * `messageId` is the inbound message the webhook already holds; `title` and `runAt` are the reminder
 * the tool was asked for. A missing message id keeps the old behaviour - no key, no collapse - because
 * a caller with no message cannot say which request it is repeating.
 */
export function taskRequestKey(
  messageId: string | null | undefined,
  title: string,
  runAt: string,
): string | null {
  const message = String(messageId ?? "").trim();
  if (!message) return null;
  const reminder = `${String(title ?? "").replace(/\s+/g, " ").trim()}|${String(runAt ?? "").trim()}`;
  return `${message}:${shortHash(reminder)}`;
}
