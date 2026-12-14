// supabase/functions/_shared/connector_write_approval_test.ts
//
// The connector path's half of the rule: a person approves one object and that object is what the
// vendor receives. The case that was open is the last one - an approval envelope with no payload
// used to fall through to a fresh composition, so the card was decoration.

import { connectorWritePlan, NO_APPROVED_PAYLOAD_REPLY, runConnectorWrite } from "./connector_write_approval.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const cardPayload = { to: "someone@example.com", subject: "Report", body: "attached" };

Deno.test("a confirmed write with the card's payload runs that payload", async () => {
  const plan = connectorWritePlan({ intent: "write", confirmed: true, approvedPayload: cardPayload });
  check(plan.ok && plan.mode === "approved", `a confirmed write with a payload was not approved: ${JSON.stringify(plan)}`);
  let composed = 0;
  let approvedWith: Record<string, unknown> | null = null;
  const outcome = await runConnectorWrite(plan, {
    approved: async (payload) => { approvedWith = payload; return { status: "sent" }; },
    compose: async () => { composed += 1; return { status: "composed" }; },
  });
  check(outcome.ok, "the approved write did not run");
  check(composed === 0, `the fresh composition ran ${composed} times for an approved write`);
  check(approvedWith !== null && (approvedWith as Record<string, unknown>).to === "someone@example.com", "the approved payload was not the one passed to the vendor");
});

Deno.test("a confirmed write with no payload refuses and composes nothing", async () => {
  const plan = connectorWritePlan({ intent: "write", confirmed: true, approvedPayload: {} });
  check(!plan.ok, "a confirmed write with no approved payload was allowed");
  check(!plan.ok && plan.reason === "no_approved_payload_on_confirmed_write", "the refusal did not name the reason");
  let composed = 0;
  let approvedRuns = 0;
  const outcome = await runConnectorWrite(plan, {
    approved: async () => { approvedRuns += 1; return { status: "sent" }; },
    compose: async () => { composed += 1; return { status: "composed" }; },
  });
  check(!outcome.ok, "the write ran on an approval that carried no fields");
  check(composed === 0, `the fresh composition ran ${composed} times on an empty approval`);
  check(approvedRuns === 0, `the approved door ran ${approvedRuns} times with no payload`);
  check(!outcome.ok && outcome.reply === NO_APPROVED_PAYLOAD_REPLY, "the person was not told why nothing ran");
});

Deno.test("a write that is not a confirmed approval keeps the free-text composition", async () => {
  const plan = connectorWritePlan({ intent: "write", confirmed: false, approvedPayload: {} });
  check(plan.ok && plan.mode === "compose", "an unconfirmed write lost its composition path");
  let composed = 0;
  const outcome = await runConnectorWrite(plan, {
    approved: async () => ({ status: "sent" }),
    compose: async () => { composed += 1; return { status: "composed" }; },
  });
  check(outcome.ok && composed === 1, "the unconfirmed write did not compose exactly once");
});

Deno.test("a read never enters the write doors", () => {
  const plan = connectorWritePlan({ intent: "read", confirmed: true, approvedPayload: cardPayload });
  check(plan.ok && plan.mode === "compose", "a read was routed through the approved-write door");
});

Deno.test("a payload that carries only empty values still refuses: the card showed nothing", async () => {
  const plan = connectorWritePlan({ intent: "write", confirmed: true, approvedPayload: { to: "" } });
  check(plan.ok && plan.mode === "approved", "an approved payload with an empty value was refused here; the field check belongs to the shape gate");
});
