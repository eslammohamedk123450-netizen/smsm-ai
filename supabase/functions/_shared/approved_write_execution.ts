// supabase/functions/_shared/approved_write_execution.ts
//
// Runs a write that a person already approved on a card, and nothing else.
//
// The shape is the mail approval's shape - a plain function, no model turn, no router - because there
// should be one way to run an approved payload rather than two. What it adds is the order, which is
// the part where a mistake costs money rather than time:
//
//   1. the approval must still be inside its window
//   2. the row must carry the payload the card showed; absent is a refusal, never a re-composition
//   3. the single-use claim is consumed BEFORE anything runs, and a refused claim means no write
//   4. only then does the executor run, with the stored payload and nothing else
//
// Steps 3 and 4 are the ones that cannot be swapped. Consuming the claim first is what makes a second
// press, a retry, a replay or a cold container safe: the claim is the lock, and a lock taken after the
// write is not a lock. `approved_write_execution_test.ts` asserts the order, so a later edit that
// moves the write in front of the claim fails rather than ships.
//
// It never accepts text to send. The caller has the row, the row has the payload, and the payload is
// what the person saw. A function that could also take a sentence would be the hole
// connector_write_approval.ts was written to close.

/**
 * The words he reads when a press runs nothing. In the code rather than in the tests because he is the
 * one pressing: a silent nothing is not an answer.
 */
export const APPROVED_WRITE_WORDS: Record<ApprovedWriteRefusal, string> = {
  stale_approval: "البطاقة دي انتهت صلاحيتها، ومش هينفّذ حاجة. اطلب تاني وأنا أجهّزلك بطاقة جديدة.",
  no_approved_payload: "مش هنفّذ: البطاقة اللي وافقت عليها مفيهاش الحقول اللي هتتبعت، ومش هبعت طلب من نص حر.",
  already_decided: "البطاقة دي اتنفذت خلاص، ومش هينفّذ تاني. لو محتاج نفس الحاجة تاني، اطلبها من جديد.",
  connector_unavailable: "مش قادرة أوصل للمزوّد دلوقتي، ومفيش حاجة اتبعتت. جرّب تاني بعد شوية.",
};

/** Why an approved write did not run. */
export type ApprovedWriteRefusal =
  /** The card is older than its window. Nothing was claimed and nothing ran. */
  | "stale_approval"
  /** The row carries no payload. The card is the consent, and its fields are missing. */
  | "no_approved_payload"
  /** The claim was already taken - a second press, a replay, or a write already in flight. */
  | "already_decided"
  /** The provider could not be reached or is not configured. Nothing ran. */
  | "connector_unavailable";

export interface ApprovedWriteRow {
  readonly requestId: string;
  /** The turn the card was issued for. Carried so a caller can bind or log it; never executed. */
  readonly originalText: string;
  /** Exactly what the card showed. Null or empty means the card showed nothing to run. */
  readonly payload: Record<string, unknown> | null;
  readonly objectRef: string | null;
  /** ISO timestamp of the card. The window is measured from here, not from when the press arrived. */
  readonly createdAt: string;
}

export interface ApprovedWriteDeps {
  /** Injected so a test can drive time; the caller passes Date.now. */
  readonly now: () => number;
  readonly ttlMs: number;
  /** Consumes the single-use claim. True only for the one caller that won it. */
  readonly claim: (requestId: string, userId: string) => Promise<boolean>;
  /**
   * A pure check on the payload, run before the claim. It exists so a payload that would be refused
   * never burns the single-use approval: the connector executor validates the shape against the tool's
   * own schema, and spending the claim first would turn "this card was malformed" into "you already
   * used it".
   */
  readonly validate?: (payload: Record<string, unknown>) => { ok: true } | { ok: false; reason: string };
  /** Runs the stored payload. Receives the payload and nothing else. */
  readonly execute: (payload: Record<string, unknown>) => Promise<unknown>;
}

export type ApprovedWriteOutcome =
  | { readonly ok: true; readonly result: unknown }
  | { readonly ok: false; readonly reason: ApprovedWriteRefusal };

function hasFields(payload: Record<string, unknown> | null | undefined): boolean {
  return Object.keys(payload ?? {}).length > 0;
}

/**
 * The order is the guarantee. Read it top to bottom; each step that refuses returns before the next
 * one can run, and the executor is unreachable without a claim.
 */
export async function runApprovedWrite(
  row: ApprovedWriteRow | null | undefined,
  userId: string,
  deps: ApprovedWriteDeps,
): Promise<ApprovedWriteOutcome> {
  if (!row) return { ok: false, reason: "stale_approval" };

  const created = Date.parse(row.createdAt);
  if (!Number.isFinite(created) || deps.now() - created > deps.ttlMs) {
    return { ok: false, reason: "stale_approval" };
  }

  if (!hasFields(row.payload)) return { ok: false, reason: "no_approved_payload" };

  const payload = row.payload as Record<string, unknown>;
  if (deps.validate) {
    const valid = deps.validate(payload);
    if (!valid.ok) return { ok: false, reason: "no_approved_payload" };
  }

  const claimed = await deps.claim(row.requestId, userId);
  if (!claimed) return { ok: false, reason: "already_decided" };

  const result = await deps.execute(payload);
  return { ok: true, result };
}
