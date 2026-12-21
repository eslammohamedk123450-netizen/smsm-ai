/**
 * The source policy as the planner's own search applies it.
 *
 * Measured 21 Dec: the three tiers governed only the settleSearch path, and the planner's search - the
 * path a price question actually takes - read none of it, so the policy protected one of two paths and
 * the other served whatever the engine returned. It was wired into index.ts and the router's test count
 * did not move, which means nothing held it: a live row was the only proof, and a live row is not a
 * test. This is the step as a function, so the behaviour is measured instead of the call site.
 */
import { applySourcePolicy, type Subject } from "../../_shared/source_policy.ts";

export type SearchRow = { url?: unknown; title?: unknown; content?: unknown; snippet?: unknown; published_date?: unknown };

export type PolicyStep = {
  /** The rows that survive, in the policy's order - the order the answer reads them in. */
  kept: SearchRow[];
  /** True when the search returned rows and every one of them was refused. */
  refusedEveryRow: boolean;
  /** What the gate row records: the subject, the path, and why each row went. */
  reason: string;
};

export function applyPolicyToSearchRows(rows: readonly SearchRow[], subject: Subject): PolicyStep {
  const policy = applySourcePolicy(
    rows.map((row) => ({
      url: String(row.url ?? ""),
      title: row.title ? String(row.title) : null,
      published: row.published_date ? String(row.published_date) : null,
      text: String(row.content ?? row.snippet ?? ""),
    })),
    { subject },
  );
  const byUrl = new Map(rows.map((row) => [String(row.url ?? ""), row]));
  const kept = policy.kept
    .map((verdict) => byUrl.get(verdict.row.url))
    .filter((row): row is SearchRow => row !== undefined);
  return {
    kept,
    refusedEveryRow: rows.length > 0 && kept.length === 0,
    reason: `subject=${subject} path=planner kept=${policy.kept.length} dropped=${policy.dropped.length} why=${policy.dropped.map((v) => v.why).join("; ").slice(0, 300)}`,
  };
}
