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
 * Measured 19 Dec over three days of the tool's own rows (tool_execution_logs, tool_name=model_attempt,
 * status=success, 17-19 Dec): the first call of a turn has a p50 of 8,290ms and a p90 of 17,184ms
 * (n=256); a later step's call has a p50 of 9,704ms and a p90 of 17,069ms (n=125); the runtime's act
 * call has a p50 of 5,990ms (n=203). A tool call's p50 is 7,335ms (reading.link_summary, n=8 - the only
 * tool with enough samples to have a median).
 *
 * The number this file shipped with, 28,800, was read from the WRONG ROW: it is the p50 of a whole turn
 * (suly_message_model_log, route=agent, n=94), not of one call, and it was then used as the typical for
 * every step. Measured 19 Dec: a turn whose planner call took 11.9s had 20 seconds of its 45 left, and
 * the next step was refused because 20 < 28.8 - one of eight turns that day that ended in turn_deadline
 * at the act step with the answer already reachable. A number read from the wrong row is a claim about a
 * call that the call does not make.
 *
 * This is a start condition, not a cap: a step that is already running is not cut, and a step that
 * cannot finish is not begun. Measured 19 Dec on workspace e64fa0e0: step-2 started at 11:43:14.596
 * with 1.1 seconds left of a 45s turn, so it could only fail - and the answer the turn already had was
 * never served.
 */
export const PLANNER_TYPICAL_MS = 8_300;
/** A later step's call, measured on the same rows: p50 9,704ms, p90 17,069ms (n=125). */
export const STEP_TYPICAL_MS = 9_700;
export const TOOL_TYPICAL_MS = 7_400;

/**
 * The typical time for the step at this index: the first call of a turn plans, and every later one acts
 * on what the earlier ones already produced. One rule, with the number its own kind was measured at.
 */
export function typicalMsForStep(stepIndex: number): number {
  return stepIndex <= 0 ? PLANNER_TYPICAL_MS : STEP_TYPICAL_MS;
}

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
 * Measured 19 Dec: the cap was 3 while a turn is 45 seconds. On the call rows the first call of a turn
 * has a p50 of 8,290ms (n=256) and a later one 9,704ms (n=125), and a turn also has to act on what the
 * planner decided - so a third attempt existed in the code and could not run, which reads as a
 * capability the turn does not have. The cap is 2, and the second attempt obeys the same start
 * condition as any other step: it begins only when the time left is more than a typical call, which is
 * now the planner's own measured call time rather than the 28,800 that was a whole turn's p50.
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
