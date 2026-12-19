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
