/**
 * A retried send is one order, not two.
 *
 * While a person presses the button, a duplicate order is a small annoyance he
 * can see and fix. Once a schedule sends on its own, the same retry becomes a
 * second order nobody asked for, and the day book shows work that never
 * happened. So a sender that can retry - a schedule, a flaky connection, a
 * double tap on a slow page - sends an idempotency key with the task, and the
 * task's id is derived from that key.
 *
 * Deriving the id rather than looking one up is what makes this hold: the order
 * row's primary key, the queued parts' own idempotency keys, and the task row
 * all key off the same id, so a retry lands on the same rows instead of a
 * second set. There is no window between "check" and "write" in which two
 * requests can both decide they are first.
 *
 * With no key the behaviour is unchanged: a fresh id, a new order. That is the
 * right default for a person pressing send twice on purpose.
 */

/** The longest key worth hashing, so a pathological body cannot grow the work. */
const MAX_KEY_LENGTH = 200;

/**
 * The caller's idempotency key, trimmed and capped. Empty means "no key", and
 * the caller gets an ordinary fresh task.
 */
export function normalizeIdempotencyKey(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  return trimmed.slice(0, MAX_KEY_LENGTH);
}

/** The task id for a key: stable for the same key, different for another. */
export async function taskIdForKey(key: string): Promise<string> {
  const normalized = normalizeIdempotencyKey(key);
  if (!normalized) throw new Error("an idempotency key is required to derive a task id");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized)));
  const hex = [...digest.slice(0, 8)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `task_${hex}`;
}

/** A fresh id, for a send with no key: a person pressing the button. */
export function freshTaskId(): string {
  return `task_${crypto.randomUUID().slice(0, 8)}`;
}

/**
 * The key a schedule uses for one occurrence. Two ticks of the same schedule in
 * the same minute are the same occurrence; tomorrow's is a different one.
 */
export function scheduleOccurrenceKey(scheduleId: string, at: string): string {
  return `schedule:${scheduleId}:${at.slice(0, 16)}`;
}
