// The turn's own deadline, owned in one place.
//
// The rule was written in a comment above a module-level `let` in index.ts and never ran: nothing ever
// assigned it, so `remaining` was always 0 and every provider call took its own budget. Measured 20 Dec
// on turn 93e75aee: the second call took its full 25,000ms with 23,000ms left in the turn.
//
// The first fix assigned it before the loop and cleared it after, and the reviewer refused it: a loop
// that throws skips the clearing, the isolate keeps a deadline in the past, and every later turn in the
// same isolate clamps its calls to the one-second floor - the same symptom, wider. So the state lives
// here, one turn opens and closes it, and the close is in a `finally`.
//
// The cleaner shape is the deadline as a parameter of the call itself, threaded through openCandidate
// and everything that races candidates. That is a wider change than this publish, so it is recorded as
// the next step rather than pretended to be done: what is proved here is that a turn which throws
// leaves nothing behind for the next one.

let deadlineAtMs = 0;

/** The deadline of the turn running now, or 0 when no turn is open. */
export function turnDeadlineAtMs(): number {
  return deadlineAtMs;
}

/**
 * Run one turn with its own deadline, and leave nothing behind.
 *
 * The body may throw - a planner that fails, a provider that refuses, a bug - and the deadline is
 * cleared either way, because the next turn in this isolate must not inherit it.
 */
export async function runInTurn<T>(input: { wallClockMs: number; nowMs: number }, body: () => Promise<T>): Promise<T> {
  deadlineAtMs = input.wallClockMs > 0 ? input.nowMs + input.wallClockMs : 0;
  try {
    return await body();
  } finally {
    deadlineAtMs = 0;
  }
}
