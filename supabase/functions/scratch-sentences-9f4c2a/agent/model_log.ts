/**
 * Which model served a turn, and which models failed on the way there.
 *
 * Every chat turn has to be answerable afterwards: the model that produced the reply, and every
 * model that was tried and did not. Without that, a person asking "which model answered this, and
 * what did it cost me" gets nothing, and a fallback is invisible.
 *
 * So a turn is described by its attempts in order plus the model that finally answered:
 * one row per failed attempt, then exactly one row for the serving model. A turn that never got an
 * answer has only failure rows, which is itself the answer to why it failed.
 *
 * This is internal accounting. Nothing here is ever shown to a person.
 */

export type ModelAttempt = {
  modelId: number | null;
  modelIdentifier: string | null;
  providerType: string | null;
  durationMs: number;
  /** Why this attempt did not answer; null on the attempt that did. */
  errorCode?: string | null;
};

export type ModelLogRow = {
  modelId: number | null;
  modelIdentifier: string | null;
  providerType: string | null;
  route: string;
  attemptNo: number;
  durationMs: number;
  attemptStatus: "success" | "error";
  errorCode: string | null;
};

export function buildModelLogRows(input: {
  route: string;
  attempts: ModelAttempt[];
  winner: ModelAttempt | null;
}): ModelLogRow[] {
  const rows: ModelLogRow[] = [];
  const route = String(input.route ?? "").trim() || "chat";
  let attemptNo = 0;

  for (const attempt of input.attempts) {
    attemptNo += 1;
    rows.push({
      modelId: attempt.modelId ?? null,
      modelIdentifier: attempt.modelIdentifier ?? null,
      providerType: attempt.providerType ?? null,
      route,
      attemptNo,
      durationMs: Math.max(0, Math.floor(attempt.durationMs || 0)),
      attemptStatus: "error",
      errorCode: attempt.errorCode ?? "attempt_failed",
    });
  }

  if (input.winner) {
    attemptNo += 1;
    rows.push({
      modelId: input.winner.modelId ?? null,
      modelIdentifier: input.winner.modelIdentifier ?? null,
      providerType: input.winner.providerType ?? null,
      route,
      attemptNo,
      durationMs: Math.max(0, Math.floor(input.winner.durationMs || 0)),
      attemptStatus: "success",
      errorCode: null,
    });
  }

  return rows;
}

/** The one row that says who answered, or null when nothing did. */
export function servingRow(rows: ModelLogRow[]): ModelLogRow | null {
  return rows.find((row) => row.attemptStatus === "success") ?? null;
}
