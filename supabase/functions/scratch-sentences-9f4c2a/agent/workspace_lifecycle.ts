// supabase/functions/ai-router/agent/workspace_lifecycle.ts
//
// What happens to the workspace row of a turn that died.
//
// The turn writes four terminal statuses (cancelled, failed for a split, completed, and the one at
// the end of the agent loop) and every one of them is on the success path. So a turn that dies in
// the middle leaves its row non-terminal, and nothing ever settles it: a row was seen at 02:23:32
// still `retrying` with no `completed_at`, carrying the retry feedback, while the retry that
// actually answered was a second row. Nothing waits on that row today, and anything that ever
// counts workspaces or waits on one would wait forever.
//
// Two rules close it. The same user message retried under a different request is the same turn, so
// the older row is dead and is named as superseded. And a row that has not moved for half an hour
// cannot still be running, so it is closed too. The window is deliberately long: a live turn can
// take tens of seconds and an agent job longer, and closing a row that is still working would be a
// worse lie than leaving one that is not.

/** A row that has not been touched for this long is not still working. */
export const STALE_WORKSPACE_MINUTES = 30;

/** The statuses a dying turn can leave behind. A terminal one is never touched. */
export const NON_TERMINAL_WORKSPACE_STATUSES = ["planning", "executing", "reviewing", "retrying"] as const;

/** The oldest `updated_at` that can still belong to a live turn. */
export function staleWorkspaceCutoff(now: number, minutes: number = STALE_WORKSPACE_MINUTES): string {
  return new Date(now - minutes * 60_000).toISOString();
}

/** The final result of a row closed because a later request is the same turn. */
export function supersededFinalResult(successorWorkspaceId: string): Record<string, unknown> {
  return { reason: "superseded", superseded_by: successorWorkspaceId };
}

/** The final result of a row closed because the invocation carrying it ended in failure. */
export function strandedFinalResult(cancelled: boolean, detail: string): Record<string, unknown> {
  return {
    reason: cancelled ? "client_cancelled" : "unhandled_router_error",
    detail: String(detail ?? "").slice(0, 300),
  };
}
