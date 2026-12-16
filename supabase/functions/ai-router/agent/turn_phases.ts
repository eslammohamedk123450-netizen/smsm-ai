// Where a turn's time goes, in our own harness, written into the record we already keep.
//
// On 15 Dec a 36-second turn could not be explained: the provider logs accounted for about 15s, the
// recorded steps for about 2.4s, and roughly 14s sat in gaps - more than half of it before the first
// step was written at all. Nothing in the row could say which phase that was, so the only honest
// answer was to measure it. This clock records the arrival-to-mark time of each named phase; the
// difference between two marks is the phase's cost.
//
// It adds no query: the summary goes into the `response_metadata` the turn already writes at the end.
export type TurnPhase = "preflight" | "claim" | "context" | "prompt" | "order" | "workspace" | "finish";

export interface TurnClock {
  mark(phase: TurnPhase): void;
  summary(): Record<string, number>;
}

/**
 * A clock that only reads the wall clock. The first mark for a phase wins, so a phase reached twice
 * on a retried path is recorded once, at the time it was first reached.
 */
export function createTurnClock(startedAt: number = Date.now()): TurnClock {
  const marks = new Map<TurnPhase, number>();
  return {
    mark(phase: TurnPhase): void {
      if (marks.has(phase)) return;
      marks.set(phase, Math.max(0, Math.round(Date.now() - startedAt)));
    },
    summary(): Record<string, number> {
      const out: Record<string, number> = {};
      for (const [phase, ms] of marks) out[phase] = ms;
      return out;
    },
  };
}
