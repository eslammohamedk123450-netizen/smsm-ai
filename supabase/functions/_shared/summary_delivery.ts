// supabase/functions/_shared/summary_delivery.ts
//
// Getting one summary to the person exactly once, on the turn that asked for it.
//
// Two doors can speak, and both were open on 15 Dec: a job that wrote its answer twice, and a job
// that pushed without claiming anything at all - the two summaries he received a minute apart had no
// `telegram_deliveries` row between them. So this path takes the claim the rest of the product takes
// (`suly_claim_telegram_delivery`), under the turn's key, before a byte goes to Telegram:
//
//   1. claim the delivery for the turn;
//   2. write the answer row once (the request id is the turn's, and suly_messages.request_id is
//      unique);
//   3. push.
//
// A claim that is already held means the turn has its answer: nothing is written and nothing is sent.
// A push that fails releases the claim, because a push that did not go out is not a delivery.

import { chatWorkRequestId, insertAssistantOnce } from "./chat_work.ts";
import { deliverMessage } from "./telegram_delivery.ts";

export interface SummaryDeliveryDeps {
  client: any;
  botToken: string | null;
  /** The channel push. Injected so the order of claim, write and push is testable. */
  send?: (input: { userId: string; text: string }) => Promise<{ delivered: boolean; reason?: string }>;
  log?: (event: Record<string, unknown>) => void;
}

export interface SummaryDeliveryInput {
  userId: string;
  conversationId: string | null;
  jobId: string;
  /** The turn the answer belongs to. Its key is the delivery claim's key. */
  userMessageId: string | null;
  text: string;
}

export interface SummaryDeliveryResult {
  delivered: boolean;
  messageId?: string | null;
  reason?: string;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

type ClaimOutcome = "claimed" | "taken" | "unavailable";

/**
 * Takes the delivery claim for this turn.
 *
 * "taken" means the turn already has its answer. "unavailable" is not a licence to speak either: the
 * claim could not be recorded, and a message nobody can account for is exactly what this prevents.
 */
async function claimDelivery(deps: SummaryDeliveryDeps, input: SummaryDeliveryInput & { key: string }): Promise<ClaimOutcome> {
  try {
    const { data, error } = await deps.client.rpc("suly_claim_telegram_delivery", {
      p_delivery_key: input.key,
      p_delivery_id: input.key,
      p_job_id: input.jobId,
      p_chat_id: null,
      p_user_id: input.userId,
      p_conversation_id: input.conversationId,
      p_text_sha256: await sha256Hex(input.text),
    });
    if (error) return "unavailable";
    return data === true ? "claimed" : "taken";
  } catch {
    return "unavailable";
  }
}

/** Gives the claim back when the push did not go out, so the next attempt can send it. */
async function releaseDelivery(deps: SummaryDeliveryDeps, key: string): Promise<void> {
  try {
    await deps.client.from("telegram_deliveries").delete().eq("delivery_key", key);
  } catch {
    // Best effort: the answer row is already the durable copy.
  }
}

/**
 * Writes and pushes one summary, once, for one turn.
 *
 * Never throws: a delivery that failed is reported, not raised, because the caller still has to end
 * the job honestly.
 */
export async function deliverSummaryOnce(
  deps: SummaryDeliveryDeps,
  input: SummaryDeliveryInput,
): Promise<SummaryDeliveryResult> {
  const log = deps.log ?? ((event: Record<string, unknown>) => console.log(JSON.stringify({ fn: "summary_delivery", ...event })));
  const text = String(input.text ?? "").trim();
  if (!text) return { delivered: false, reason: "empty_answer", messageId: null };
  if (!input.conversationId) return { delivered: false, reason: "no_conversation", messageId: null };

  const key = await turnKeyOf(input);
  const claim = await claimDelivery(deps, { ...input, key, text });
  if (claim === "taken") {
    log({ event: "delivery_already_claimed", job_id: input.jobId, key });
    return { delivered: true, reason: "already_delivered", messageId: null };
  }
  if (claim === "unavailable") {
    log({ event: "delivery_claim_unavailable", job_id: input.jobId, key });
    return { delivered: false, reason: "claim_unavailable", messageId: null };
  }

  const written = await insertAssistantOnce(deps.client, {
    userId: input.userId,
    conversationId: input.conversationId,
    jobId: key,
    text,
  });
  if (!written.messageId) {
    await releaseDelivery(deps, key);
    log({ event: "answer_not_stored", job_id: input.jobId });
    return { delivered: false, reason: "not_stored", messageId: null };
  }

  const send = deps.send ?? (async ({ userId, text: body }) =>
    await deliverMessage({ supabase: deps.client as never, botToken: deps.botToken }, { userId, text: body }));
  const sent = await send({ userId: input.userId, text });
  if (!sent.delivered) {
    await releaseDelivery(deps, key);
    return { delivered: false, reason: sent.reason ?? "push_failed", messageId: written.messageId };
  }
  log({ event: "summary_delivered", job_id: input.jobId, key, written: written.written });
  return { delivered: true, messageId: written.messageId, reason: written.written ? undefined : "already_stored" };
}

/**
 * The delivery key for a turn.
 *
 * The turn owns the message: two questions about the same book are two turns and two replies, and a
 * reclaimed job on the same turn cannot write a second one. A job opened without a turn can only be
 * keyed by itself.
 */
export async function turnKeyOf(input: { conversationId: string | null; userMessageId: string | null; jobId: string }): Promise<string> {
  if (input.conversationId && input.userMessageId) return `turn:${input.conversationId}:${input.userMessageId}`;
  return `job:${input.jobId}`;
}

/** The request id the answer row is written under: derived from the same turn key, never from the job. */
export async function turnRequestId(input: { conversationId: string | null; userMessageId: string | null; jobId: string }): Promise<string> {
  return await chatWorkRequestId(await turnKeyOf(input));
}
