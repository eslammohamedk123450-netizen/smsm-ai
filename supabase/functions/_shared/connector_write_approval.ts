// supabase/functions/_shared/connector_write_approval.ts
//
// The connector path's own version of the rule the skill path now enforces: what the card showed is
// what runs, and a confirmed write with nothing on the card does not fall back to a fresh
// composition.
//
// The hole this closes: a client could echo the approval envelope - the request id and the original
// text - with no payload at all. The router consumed the approval and then composed a brand new
// write from the message text, so the person approved one object and the vendor received another.
// Absent is not the same as unchanged.

export type ConnectorWritePlan =
  | { readonly ok: true; readonly mode: "approved"; readonly payload: Record<string, unknown> }
  | { readonly ok: true; readonly mode: "compose" }
  | { readonly ok: false; readonly reason: "no_approved_payload_on_confirmed_write"; readonly reply: string };

export const NO_APPROVED_PAYLOAD_REPLY =
  "مش هنفّذ الإجراء ده: الموافقة اللي وصلتني مفيهاش الحقول اللي كانت في الكارت، ومش هبعت طلب من نص حر بعد الموافقة. اطلب الإجراء تاني ووافق على المعاينة اللي فيها الحقول.";

/**
 * Which door a connector write goes through.
 *
 * - A confirmed write with an approved payload runs that payload, and nothing else.
 * - A confirmed write with no payload refuses: the card is the consent, and its fields are missing.
 * - A write that is not a confirmed approval keeps the old free-text composition, because there is
 *   no card to have shown anything.
 */
export function connectorWritePlan(input: {
  intent: "read" | "write" | null;
  confirmed: boolean;
  approvedPayload: Record<string, unknown>;
}): ConnectorWritePlan {
  const hasPayload = Object.keys(input.approvedPayload ?? {}).length > 0;
  if (input.intent !== "write") return { ok: true, mode: "compose" };
  if (hasPayload) return { ok: true, mode: "approved", payload: input.approvedPayload };
  if (input.confirmed) return { ok: false, reason: "no_approved_payload_on_confirmed_write", reply: NO_APPROVED_PAYLOAD_REPLY };
  return { ok: true, mode: "compose" };
}

/**
 * The single door the write goes through: the plan decides, and only the door it names is called.
 * Written this way so a test can assert the other door was never opened.
 */
export async function runConnectorWrite<T>(
  plan: ConnectorWritePlan,
  doors: { approved: (payload: Record<string, unknown>) => Promise<T>; compose: () => Promise<T> },
): Promise<{ ok: true; mode: "approved" | "compose"; result: T } | { ok: false; reason: string; reply: string }> {
  if (!plan.ok) return { ok: false, reason: plan.reason, reply: plan.reply };
  if (plan.mode === "approved") return { ok: true, mode: "approved", result: await doors.approved(plan.payload) };
  return { ok: true, mode: "compose", result: await doors.compose() };
}
