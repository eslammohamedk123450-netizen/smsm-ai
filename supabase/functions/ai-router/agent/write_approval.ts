// supabase/functions/ai-router/agent/write_approval.ts
//
// A changed argument is a changed consent.
//
// The card shows one set of fields. The confirmed turn arrives with whatever the planner composed
// the second time, which is a fresh decision and not the card's object. The connector path compared
// the two and refused; the skill path compared nothing, so calendar and the GitHub writes could run
// fields the person never saw. This is the comparison, in one place, for every write that has a card.
//
// The rule is a refusal, not a warning: if the confirmed arguments differ from the ones the card
// showed, the write does not run and the person is told which field changed.

export interface ApprovedWrite {
  readonly tool: string;
  readonly preview: Record<string, unknown>;
}

export type WriteApprovalVerdict =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "no_approval_on_record" | "tool_changed" | "argument_changed"; readonly field?: string };

/**
 * Stable JSON for comparison: keys sorted, so two objects that carry the same values compare equal
 * whatever order the planner emitted them in. Undefined members are dropped the way JSON drops them.
 */
export function canonicalJson(value: unknown): string {
  const walk = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(walk);
    if (input && typeof input === "object") {
      const record = input as Record<string, unknown>;
      const output: Record<string, unknown> = {};
      for (const key of Object.keys(record).sort()) {
        const item = record[key];
        if (item === undefined) continue;
        output[key] = walk(item);
      }
      return output;
    }
    return input ?? null;
  };
  return JSON.stringify(walk(value));
}

/** The first field whose value differs, so the refusal can name it instead of saying "something". */
export function firstChangedField(approved: Record<string, unknown>, proposed: Record<string, unknown>): string | null {
  const keys = Array.from(new Set([...Object.keys(approved), ...Object.keys(proposed)])).sort();
  for (const key of keys) {
    if (canonicalJson(approved[key] ?? null) !== canonicalJson(proposed[key] ?? null)) return key;
  }
  return null;
}

/**
 * Does this confirmed write carry the arguments the card showed?
 *
 * No approval on record refuses: a confirmation with nothing stored beside the turn it claims is
 * not an approval, whatever the client says about it.
 */
export function writeApprovalVerdict(
  approved: ApprovedWrite | null,
  tool: string,
  input: Record<string, unknown>,
): WriteApprovalVerdict {
  if (!approved) return { ok: false, reason: "no_approval_on_record" };
  if (approved.tool !== tool) return { ok: false, reason: "tool_changed", field: tool };
  if (canonicalJson(approved.preview) === canonicalJson(input)) return { ok: true };
  const field = firstChangedField(approved.preview, input);
  return { ok: false, reason: "argument_changed", field: field ?? undefined };
}

/** The refusal, in the person's language, naming the field that moved. */
export function writeApprovalReply(verdict: WriteApprovalVerdict): string {
  if (verdict.ok) return "";
  if (verdict.reason === "no_approval_on_record") {
    return "مش هنفّذ الإجراء ده: مفيش عندي نسخة من اللي وافقت عليه في الكارت. اطلب الإجراء تاني وشوف المعاينة قبل الموافقة.";
  }
  if (verdict.reason === "tool_changed") {
    return "الإجراء اللي جاي دلوقتي مش هو اللي كان في الكارت، فمش هنفّذه. اطلب الإجراء تاني ووافق على المعاينة الجديدة.";
  }
  return `الطلب اتغيّر بعد ما وافقت: الحقل «${verdict.field ?? ""}» مش زي اللي كان في الكارت، فمش هنفّذ الإجراء. راجع المعاينة ووافق من جديد.`;
}

/**
 * The only door a confirmed write goes through: the comparison runs first, and the executor is
 * called only when the arguments are the ones the card showed.
 */
export async function runApprovedWrite<T>(
  approved: ApprovedWrite | null,
  tool: string,
  input: Record<string, unknown>,
  execute: () => Promise<T>,
): Promise<{ ok: true; result: T } | { ok: false; verdict: WriteApprovalVerdict; reply: string }> {
  const verdict = writeApprovalVerdict(approved, tool, input);
  if (!verdict.ok) return { ok: false, verdict, reply: writeApprovalReply(verdict) };
  return { ok: true, result: await execute() };
}
