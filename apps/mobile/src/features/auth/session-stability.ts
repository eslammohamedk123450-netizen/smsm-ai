/**
 * Keeping a signed-in person's identity steady across a token refresh.
 *
 * The auth client hands back a brand-new user object every time it emits an event, including the
 * hourly token refresh that a send can trigger. Screens that key their work on the user object
 * therefore treat a refresh as if the person had just signed in: they throw away their state and
 * rebuild. A refresh must leave identity alone, so everything keyed on the account id stays put.
 */
export function stableUser<T extends { id: string }>(previous: T | null, next: T | null): T | null {
  if (!previous || !next) return next;
  return previous.id === next.id ? previous : next;
}

/**
 * The admission answer to show while it is being checked again.
 *
 * The previous answer survives only while it belongs to the same account, so a re-check for the
 * same person never blanks the screen, and a different account never inherits the last one's.
 */
export function admissionWhileChecking(
  previous: { userId: string; admitted: boolean } | null,
  userId: string | null,
): boolean | null {
  if (!userId || !previous || previous.userId !== userId) return null;
  return previous.admitted;
}
