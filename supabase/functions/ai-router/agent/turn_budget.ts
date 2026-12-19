// How long one turn may take, in one place.
//
// Measured 19 Dec: a turn started at 08:52:39Z, its third planner call started at 08:53:38Z and never
// came back. Every call had its own timeout; the turn had none, the platform killed the isolate, and
// the rows it had opened stayed `running` for good - the person watched a typing indicator that would
// never stop. A dead turn is worse than a bad answer, so the turn carries a budget.
//
// Two numbers existed for the same idea before this file (75s in agent/head.ts, 45s in
// agent/staged_loop.ts) with nothing written down about why they differed. This is the number for the
// turn: the edge platform's own limit is the hard ceiling, and a turn must end with time left to write
// its own failure row, because a row written after the isolate dies is a row that never happens.
//
// agent/head.ts keeps its own 75s: it runs the staged head path with its own caps object and its own
// test pins the number, and folding it in here without measuring that path first would change a
// behaviour nobody has measured. That is recorded as an open question, not as a decision.
export const TURN_WALL_CLOCK_MS = 45_000;

/**
 * How long a step of each kind takes, measured, so a step is not started with less time than it needs.
 *
 * Measured 19 Dec over the day's own rows: the planner's successful calls have a p50 of 28,792ms and a
 * p90 of 48,154ms (suly_message_model_log, route=agent, n=94), and a tool call's p50 is 7,335ms
 * (tool_execution_logs, reading.link_summary, n=8 - the only tool with enough samples to have a median).
 * A 45s turn therefore fits one planner call and one tool, and not two planner calls.
 *
 * This is a start condition, not a cap: a step that is already running is not cut, and a step that
 * cannot finish is not begun. Measured 19 Dec on workspace e64fa0e0: step-2 started at 11:43:14.596
 * with 1.1 seconds left of a 45s turn and a planner that needs 28.8, so it could only fail - and the
 * answer the turn already had was never served.
 */
export const PLANNER_TYPICAL_MS = 28_800;
export const TOOL_TYPICAL_MS = 7_400;

/**
 * Whether a step of this kind may start with this much time left.
 *
 * `budgetMs` is the turn's whole budget, and it is what keeps the rule from swallowing a short turn: when
 * one typical call is longer than the entire budget, no step could ever start, so the rule degrades to
 * the old check - any time left at all - and the race that cuts the call at the deadline still holds.
 * A short turn cannot be planned around; it can only be cut.
 */
export function canStartStep(input: { remainingMs: number; typicalMs: number; budgetMs?: number }): boolean {
  if (!Number.isFinite(input.remainingMs)) return true;
  if (!Number.isFinite(input.typicalMs) || input.typicalMs <= 0) return true;
  const budget = input.budgetMs;
  if (typeof budget === "number" && Number.isFinite(budget) && budget > 0 && input.typicalMs >= budget) {
    return input.remainingMs > 0;
  }
  return input.remainingMs > input.typicalMs;
}

/**
 * How many planner attempts one step may spend, and when a second one may start.
 *
 * Measured 19 Dec: the planner's p50 is 28,792ms, so three attempts at the old cap of 3 could only fit
 * in a turn of 86 seconds - the third attempt existed in the code and could never run, which reads as a
 * capability the turn does not have. The cap is 2, and the second attempt obeys the same start condition
 * as any other step: it begins only when the time left is more than a typical call.
 */
export const PLANNER_ATTEMPT_CAP = 2;

/** Whether the planner may spend another attempt, given how many it has spent and how long it has been. */
export function plannerAttemptAllowed(input: { attemptsSoFar: number; elapsedMs: number; budgetMs: number }): boolean {
  if (input.attemptsSoFar >= PLANNER_ATTEMPT_CAP) return false;
  // The first attempt is the turn's own business: the loop's start condition already decided whether
  // there was time to plan at all.
  if (input.attemptsSoFar <= 0) return true;
  const remainingMs = input.budgetMs - input.elapsedMs;
  return canStartStep({ remainingMs, typicalMs: PLANNER_TYPICAL_MS, budgetMs: input.budgetMs });
}
