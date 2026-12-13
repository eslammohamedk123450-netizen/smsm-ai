// Who is allowed to register our GitHub App.
//
// Registering the app is the one action that decides whose GitHub account the product's app lives
// in. It happens once, from a page anyone can open, and until now it answered any caller. These
// rules close that: the caller must be the owner's own session, and once an app is registered the
// registration endpoints refuse rather than replace it.
//
// The second rule matters more than the first. An owner check only decides who gets through the
// door; it says nothing about what happens to the app already in the room. Without the refusal, a
// single bypass - a replayed token, a stolen session, a future bug in this very file - would let a
// later caller overwrite the app id, client id, secret and private key, and "whoever finishes last
// owns the product's GitHub app" is a worse state than the open door, because it looks closed.

export type RegistrationAction = "start" | "finish";

export type RegistrationDenial =
  | "already_configured"
  | "owner_only"
  | "unknown_action";

export interface RegistrationInput {
  /** Whether an app is already registered. Read from the row, not from the caller. */
  configured: boolean;
  /** The owner's user id. One person: the product owner, not any admitted account. */
  ownerUserId: string;
  /** The user id proven by the caller's session token, or null when no token was proven. */
  callerUserId: string | null;
  /** Whether that user's profile is admitted. An unadmitted session is not the owner. */
  callerAdmitted: boolean;
}

export type RegistrationDecision =
  | { allowed: true; userId: string }
  | { allowed: false; reason: RegistrationDenial };

const deny = (reason: RegistrationDenial): RegistrationDecision => ({ allowed: false, reason });

/** The gate both registration endpoints run before doing anything else. */
export function registrationGate(action: RegistrationAction, input: RegistrationInput): RegistrationDecision {
  if (action !== "start" && action !== "finish") return deny("unknown_action");
  if (input.configured) return deny("already_configured");
  if (!input.callerUserId) return deny("owner_only");
  if (!input.callerAdmitted) return deny("owner_only");
  if (input.callerUserId.trim() !== input.ownerUserId.trim()) return deny("owner_only");
  return { allowed: true, userId: input.callerUserId.trim() };
}
