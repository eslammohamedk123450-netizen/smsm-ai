// The wiring, not the helper: the claim must run under the continuation's own id, and the approval
// must still be bound to the turn's id. Those two were the same variable, which is why a press
// claimed a finished request and the write never ran.
import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";

const source = await Deno.readTextFile(new URL("./index.ts", import.meta.url));

Deno.test("an approval claims a continuation id of its own", () => {
  assert(
    source.includes("? await approvalContinuationId(approvalRequestId)"),
    "the claim id must be derived from the approval, not the finished turn's id",
  );
});

Deno.test("the approval envelope is still bound to the turn's id", () => {
  const call = source.slice(source.indexOf("isConnectorApprovalBoundToRequest("));
  const body = call.slice(0, call.indexOf(");"));
  assert(body.includes("turnRequestId"), `the binding must read the turn's id, got: ${body}`);
  assert(!body.includes("billingTaskId"), "the binding must not read the continuation's claim id");
});

Deno.test("the claim itself still runs under the continuation id", () => {
  const call = source.slice(source.indexOf('supabase.rpc("suly_claim_ai_request"'));
  const body = call.slice(0, call.indexOf("});"));
  assert(body.includes("p_request_id: billingTaskId"), `the claim must use the continuation id: ${body}`);
});
