// supabase/functions/_shared/approved_connector_write.ts
//
// The connector's version of an approved write, composed so that the three money rules hold in one
// place and a caller cannot get them in the wrong order:
//
//   window -> payload present -> payload valid for the tool -> claim -> write
//
// The validity check is before the claim on purpose. The connector executor refuses a payload whose
// fields are missing or unknown, and that refusal must not spend the approval: "this card was
// malformed" and "you already used it" are different sentences to the person reading them.
//
// The executor is injected rather than imported so this module stays pure - the composio call, the
// toolkit and the action are the caller's, and a test can prove the order without a network. What is
// NOT injectable is the order itself, which is the point.

import { APPROVED_WRITE_WORDS, runApprovedWrite, type ApprovedWriteRefusal, type ApprovedWriteRow } from "./approved_write_execution.ts";

export interface ApprovedConnectorWriteInput {
  readonly row: ApprovedWriteRow | null | undefined;
  readonly userId: string;
  readonly now: () => number;
  readonly ttlMs: number;
  /** Consumes the single-use claim. True only for the caller that won it. */
  readonly claim: (requestId: string, userId: string) => Promise<boolean>;
  /** Pure: is this payload complete and shaped for the tool the card named? Runs before the claim. */
  readonly validate: (payload: Record<string, unknown>) => { ok: true } | { ok: false; reason: string };
  /** The write itself. Receives the payload the card showed and nothing else. */
  readonly execute: (payload: Record<string, unknown>) => Promise<unknown>;
}

export type ApprovedConnectorOutcome =
  | { readonly ok: true; readonly result: unknown }
  | { readonly ok: false; readonly reason: ApprovedWriteRefusal | "payload_not_valid_for_tool"; readonly words: string };

export async function runApprovedConnectorWrite(
  input: ApprovedConnectorWriteInput,
): Promise<ApprovedConnectorOutcome> {
  const outcome = await runApprovedWrite(input.row, input.userId, {
    now: input.now,
    ttlMs: input.ttlMs,
    claim: input.claim,
    validate: input.validate,
    execute: input.execute,
  });
  if (outcome.ok) return { ok: true, result: outcome.result };
  return { ok: false, reason: outcome.reason, words: APPROVED_WRITE_WORDS[outcome.reason] };
}
