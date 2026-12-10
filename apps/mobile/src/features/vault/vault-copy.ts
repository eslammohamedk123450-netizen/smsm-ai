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

export type DepositState = { state: string; service: string; account: string; createdAt?: string };

/** One comparable form of "this key, on this account". */
export function depositKey(deposit: { service: string; account: string }): string {
  return `${String(deposit.service ?? "").trim().toLowerCase()}|${String(deposit.account ?? "").trim().toLowerCase()}`;
}

/**
 * His rule, in his words: the same service on the same account is one key - a second deposit for it
 * takes from the same allowance and helps nothing, so it is never counted and never offered. The
 * same service on a different account is deliberate, because that is how he gets more allowance;
 * those are all live, and the rotation between them is the feature.
 *
 * So a deposit waits for him when nothing else already holds that service on that account - an
 * adopted deposit, or an earlier pending one. The rest keep their row under a quiet label.
 */
export function splitDeposits<T extends DepositState>(deposits: T[]) {
  const ordered = [...deposits].sort((a, b) => String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")));
  // Every key he has already adopted is spoken for, no matter when the adopted row happens to sit in
  // the list. Walking the rows in time order and learning about adoption as we go counted a deposit
  // as waiting when it arrived before the row that adopted the same key, which put one key he
  // already has in front of him as a decision he cannot make: adopting it fails, because the name
  // is taken by his own entry.
  const claimed = new Set<string>();
  for (const deposit of deposits) {
    if (deposit.state === "adopted") claimed.add(depositKey(deposit));
  }
  const waiting: T[] = [];
  const duplicates: T[] = [];
  const history: T[] = [];
  for (const deposit of ordered) {
    if (deposit.state === "adopted") {
      claimed.add(depositKey(deposit));
      history.push(deposit);
      continue;
    }
    if (deposit.state !== "pending") {
      history.push(deposit);
      continue;
    }
    const key = depositKey(deposit);
    if (claimed.has(key)) {
      duplicates.push(deposit);
      continue;
    }
    claimed.add(key);
    waiting.push(deposit);
  }
  return { waiting, duplicates, history, pendingWaiting: waiting.length, duplicateCount: duplicates.length };
}

/** The little a grant has to show to be checked against the entries that exist. */
export type GrantState = { slotKey: string };

/** A permission whose secret is gone cannot work, so it is not counted among the working ones. */
export function liveGrants<T extends GrantState>(grants: T[], entrySlots: Iterable<string>): T[] {
  const slots = new Set(entrySlots);
  return grants.filter((grant) => slots.has(grant.slotKey));
}

export type DepositGroup<T> = { service: string; deposits: T[] };

/**
 * The waiting deposits, grouped by service, biggest group first. Forty-six of them is a lot to
 * answer one at a time, and he asked for batches rather than a hidden number.
 */
export function groupDepositsByService<T extends { service: string }>(deposits: T[]): DepositGroup<T>[] {
  const groups = new Map<string, T[]>();
  for (const deposit of deposits) {
    const service = String(deposit.service ?? "").trim();
    const list = groups.get(service) ?? [];
    list.push(deposit);
    groups.set(service, list);
  }
  return [...groups.entries()]
    .map(([service, list]) => ({ service, deposits: list }))
    .sort((a, b) => b.deposits.length - a.deposits.length || a.service.localeCompare(b.service));
}

