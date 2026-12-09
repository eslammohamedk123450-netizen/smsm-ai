/**
 * What the vault says to the person who owns it.
 *
 * Two rules, both learned the hard way: a machine word (a slot key, an action name, a vendor name)
 * never reaches the screen, and a note we wrote for ourselves never reaches the screen either.
 */

/** What a secret may be used for, said the way a person says it. The vault stores an action name,
 *  which is a machine word: it is read here and never printed as it is. */
const ACTION_WORDS: Record<string, string> = {
  read: "قراءة",
  send: "إرسال",
  write: "تسجيل",
  search: "بحث",
  chat: "محادثة",
};

export function plainAction(action: string): string {
  const key = String(action ?? "").trim().toLowerCase();
  return ACTION_WORDS[key] ?? "استخدام";
}

/**
 * A deposit's note, only when it was written for the person. Our own diagnostics are appended after
 * a separator when a deposit is handled, and anything that is not in his language is somebody
 * else's working text; neither belongs on his screen.
 */
export function personFacingNote(note: string | null | undefined): string {
  const own = String(note ?? "").split(" | ")[0].trim();
  if (!own) return "";
  return /[\u0600-\u06FF]/.test(own) ? own : "";
}

export type DepositState = { state: string; service: string };
export type GrantState = { slotKey: string };

/**
 * A deposit for a service he already has a key for cannot be adopted under that name, so it is not
 * a decision waiting for him: it is history. Only deposits he can act on are counted as waiting;
 * the rest keep their row, under a quiet label, so he still sees what arrived.
 */
export function splitDeposits<T extends DepositState>(deposits: T[], entrySlots: Iterable<string>) {
  const slots = new Set(entrySlots);
  const waiting: T[] = [];
  const duplicates: T[] = [];
  for (const deposit of deposits) {
    if (deposit.state === "pending" && slots.has(deposit.service)) duplicates.push(deposit);
    else waiting.push(deposit);
  }
  return {
    waiting,
    duplicates,
    pendingWaiting: waiting.filter((deposit) => deposit.state === "pending").length,
    duplicateCount: duplicates.length,
  };
}

/** A permission whose secret is gone cannot work, so it is not counted among the working ones. */
export function liveGrants<T extends GrantState>(grants: T[], entrySlots: Iterable<string>): T[] {
  const slots = new Set(entrySlots);
  return grants.filter((grant) => slots.has(grant.slotKey));
}

