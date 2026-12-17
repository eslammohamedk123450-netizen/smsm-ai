// The reviewer's verdict row, written and checked.
//
// supabase-js does not throw when an insert fails: it resolves with `{ error }`. A write wrapped in
// try/catch therefore reports success on the very failure it exists to survive, and the row that
// proves the reviewer decided is missing in exactly the case someone would go looking for it.
// Measured 17 Dec on the deployed build: the row was added for diagnosability, and the only failure
// path it had could not fire.

export interface VerdictRowOutcome {
  recorded: boolean;
  error: string | null;
}

type InsertResult = { error?: { message?: string } | null } | null | undefined;

/**
 * Write one verdict row and report what happened. A failure goes to `onFailure`, which is a different
 * sink from the row itself, so the failure is still visible when the row is not.
 */
export async function recordReviewerVerdict(
  insert: () => PromiseLike<InsertResult> | InsertResult,
  onFailure: (message: string) => Promise<unknown> | unknown,
): Promise<VerdictRowOutcome> {
  try {
    const result = await insert();
    const failure = result?.error ?? null;
    if (!failure) return { recorded: true, error: null };
    const message = failure.message ?? "the insert returned an error with no message";
    await onFailure(message);
    return { recorded: false, error: message };
  } catch (thrown) {
    const message = thrown instanceof Error ? thrown.message : String(thrown);
    await onFailure(message);
    return { recorded: false, error: message };
  }
}
