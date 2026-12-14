// An approved press is a new claim, not a retry of the turn that produced the card.
//
// The press re-sends the finished turn's id, suly_claim_ai_request answers a finished id with
// "already completed", and the write never ran. These hold the two properties that let the
// continuation claim an id of its own without losing the guarantee the idempotency exists for.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { approvalContinuationId } from "./approval_continuation.ts";

const APPROVAL_A = "11111111-2222-4333-8444-555555555555";
const APPROVAL_B = "bbbb2222-2222-4222-8333-444444444444";
const TURN_ID = "99999999-8888-4777-8666-555555555555";

Deno.test("the same card pressed twice is the same claim", async () => {
  const first = await approvalContinuationId(APPROVAL_A);
  const second = await approvalContinuationId(APPROVAL_A);
  assertEquals(first, second, "a second press must find the same claim, or it writes twice");
  assertEquals(first, await approvalContinuationId(APPROVAL_A.toUpperCase()), "the id is not case-sensitive");
});

Deno.test("a different card is a different claim", async () => {
  assert(
    await approvalContinuationId(APPROVAL_A) !== await approvalContinuationId(APPROVAL_B),
    "two cards must not share a claim",
  );
});

Deno.test("the continuation id is a real UUID and is not the turn or the approval id", async () => {
  const derived = await approvalContinuationId(APPROVAL_A);
  assert(
    /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(derived),
    `not a version 5 UUID: ${derived}`,
  );
  assert(derived !== APPROVAL_A, "the claim id must be its own id, not the approval's");
  assert(derived !== TURN_ID, "the claim id must not be the finished turn's id");
});
