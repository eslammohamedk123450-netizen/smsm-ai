// The one ordered list, as the router reads it.
//
// His words at 02:33: one ordered list, resolved in one place, and every service takes
// its model from that list instead of each lane choosing for itself. The rows live in
// suly_model_order and are read through suly_service_model_order; this module is the
// pure half, so the date switch can be tested without a database.
//
// The switch is a date on a row, never a flag someone flips:
//   until 2026-12-16T00:00+02:00  the free models carry general traffic
//   from  2026-12-16T00:00+02:00  suly-nova-1.0, then deepseek-v4.1-flash:free, then
//                                 the rest of the order
// Nothing has to be deployed or clicked on the day. The rows that start that morning
// are already there, and the rows that end that morning stop applying by themselves.

export interface OrderRow {
  job: string;
  orderPosition: number;
  modelIdentifier: string;
  enabled: boolean;
  activeFrom: string;
  /** The table column is order_position: `position` is a reserved word in Postgres. */
  /** Null means it keeps applying until someone changes it. */
  activeUntil: string | null;
}

/**
 * The order that applies at `at`, for `job`, one model per position.
 * A job-specific row beats the shared `*` row on the same position.
 */
export function activeOrder(rows: readonly OrderRow[], job: string, at: Date): OrderRow[] {
  const applicable = rows.filter((row) => {
    if (!row.enabled) return false;
    if (row.job !== job && row.job !== "*") return false;
    const from = Date.parse(row.activeFrom);
    if (Number.isNaN(from) || from > at.getTime()) return false;
    if (row.activeUntil === null) return true;
    const until = Date.parse(row.activeUntil);
    return Number.isNaN(until) ? false : at.getTime() < until;
  });

  const bySlot = new Map<number, OrderRow>();
  for (const row of applicable) {
    const held = bySlot.get(row.orderPosition);
    if (!held || (held.job === "*" && row.job === job)) bySlot.set(row.orderPosition, row);
  }
  return [...bySlot.values()].sort((a, b) => a.orderPosition - b.orderPosition);
}

/** Just the identifiers, in the order they should be tried. */
export function orderedIdentifiers(rows: readonly OrderRow[], job: string, at: Date): string[] {
  return activeOrder(rows, job, at).map((row) => row.modelIdentifier);
}
