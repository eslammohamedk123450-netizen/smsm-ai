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
  /**
   * The document this summary belongs to, when there is one.
   *
   * A document's summary is delivered once, not once per turn. On 15 Dec the same 2,536 characters
   * went to him three times - 20:58:38, 21:19:04, 21:57:06 - because the claim was keyed on the turn
   * and every new turn was a fresh claim. The work was done and the record of it being delivered was
   * what was missing, so the claim moves to the document and `delivered_at` on its row is the mark.
   */
  documentId?: string | null;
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

/** Which job holds the claim on a turn, when the claim table can be read. */
async function claimHolder(deps: SummaryDeliveryDeps, key: string): Promise<string | null> {
  try {
    const { data, error } = await deps.client.from("telegram_deliveries").select("job_id").eq("delivery_key", key).limit(1);
    if (error || !Array.isArray(data) || data.length === 0) return null;
    const id = (data[0] as { job_id?: unknown }).job_id;
    return typeof id === "string" ? id : null;
  } catch {
    return null;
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


/** The newest message he sent in this conversation, or null. The turn a job without one belongs to. */
async function newestUserMessageId(deps: SummaryDeliveryDeps, conversationId: string | null): Promise<string | null> {
  if (!conversationId) return null;
  try {
    const { data, error } = await deps.client
      .from("suly_messages")
      .select("id")
      .eq("conversation_id", conversationId)
      .eq("role", "user")
      .order("created_at", { ascending: false })
      .limit(1);
    if (error || !Array.isArray(data) || data.length === 0) return null;
    const id = (data[0] as { id?: unknown }).id;
    return typeof id === "string" ? id : null;
  } catch {
    return null;
  }
}


/**
 * Whether this document's summary has already gone to him.
 *
 * A read that fails is treated as "not delivered": refusing to deliver because a read failed would
 * turn a transient error into a summary he never receives, and the claim below still prevents a
 * second push within the same document.
 */
async function documentAlreadyDelivered(deps: SummaryDeliveryDeps, input: SummaryDeliveryInput): Promise<boolean> {
  try {
    const { data, error } = await deps.client
      .from("document_summaries")
      .select("delivered_at")
      .eq("document_id", input.documentId)
      .eq("user_id", input.userId)
      .maybeSingle();
    if (error || !data) return false;
    return Boolean((data as Record<string, unknown>).delivered_at);
  } catch {
    return false;
  }
}

/** Takes the mark back when the push did not go out: a push that failed is not a delivery. */
async function clearDocumentDelivered(deps: SummaryDeliveryDeps, input: SummaryDeliveryInput): Promise<void> {
  try {
    await deps.client
      .from("document_summaries")
      .update({ delivered_at: null })
      .eq("document_id", input.documentId)
      .eq("user_id", input.userId);
  } catch {
    // A mark that will not clear costs him a second copy at worst; it never costs him the first.
  }
}

/** Marks the document's summary as handed over. Written before the push, cleared if the push fails. */
async function stampDocumentDelivered(deps: SummaryDeliveryDeps, input: SummaryDeliveryInput): Promise<void> {
  try {
    await deps.client
      .from("document_summaries")
      .update({ delivered_at: new Date().toISOString() })
      .eq("document_id", input.documentId)
      .eq("user_id", input.userId);
  } catch {
    // The claim still holds for this document, so a failed stamp costs the mark, not a second push.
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

  // A job that knows its conversation but not its turn must not fall back to keying on itself: that
  // is exactly how two jobs on one document each took a claim and each wrote an answer (15 Dec,
  // 8d0a59bf and d0092f36, 56 seconds apart). The turn is found in the conversation, or nothing is
  // delivered and the caller is told why.
  const userMessageId = input.userMessageId ?? await newestUserMessageId(deps, input.conversationId);
  if (!userMessageId) {
    log({ event: "delivery_turn_unknown", job_id: input.jobId, conversation_id: input.conversationId });
    return { delivered: false, reason: "turn_unknown", messageId: null };
  }
  // A document's summary is claimed once for the document; anything else is claimed for its turn.
  const key = input.documentId ? `doc:${input.documentId}` : await turnKeyOf({ ...input, userMessageId });
  if (input.documentId && await documentAlreadyDelivered(deps, input)) {
    log({ event: "summary_already_delivered", document_id: input.documentId, job_id: input.jobId, key });
    return { delivered: false, reason: "already_delivered", messageId: null };
  }
  const claim = await claimDelivery(deps, { ...input, userMessageId, key, text });
  if (claim === "taken") {
    const holder = await claimHolder(deps, key);
    if (holder === input.jobId) {
      // This job took the turn earlier and its push landed; there is nothing left to send.
      log({ event: "delivery_already_sent", job_id: input.jobId, key });
      return { delivered: true, reason: "already_delivered", messageId: null };
    }
    // Another job answered this turn. This job delivered nothing, so its row says duplicate rather
    // than completed: a row that says completed beside a delivery another job made is the ledger
    // repeating a claim that is not this job's to make.
    log({ event: "delivery_duplicate_turn", job_id: input.jobId, key, holder });
    return { delivered: false, reason: "duplicate", messageId: null };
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
  if (written.messageId) {
    // The claim is stamped onto the row it produced. Without this the message and the delivery cannot
    // be tied together, and a row with delivery_id null next to a claimed delivery is the same
    // disagreement between the record and what happened that this path exists to stop.
    try {
      await deps.client.from("suly_messages").update({ delivery_id: key }).eq("id", written.messageId);
    } catch {
      log({ event: "delivery_id_not_stamped", job_id: input.jobId, message_id: written.messageId });
    }
  }
  if (!written.messageId) {
    await releaseDelivery(deps, key);
    log({ event: "answer_not_stored", job_id: input.jobId });
    return { delivered: false, reason: "not_stored", messageId: null };
  }

  const send = deps.send ?? (async ({ userId, text: body }) =>
    await deliverMessage({ supabase: deps.client as never, botToken: deps.botToken, fetchImpl: fetch }, { userId, text: body }));
  // The mark goes down BEFORE the push, and a failed push clears it. The other order leaves a window
  // between the message going out and the mark landing, and a crash in that window means the next
  // turn sees "not delivered" and sends the same text again. The owner's rule for this product is
  // that silence beats the same text twice, so the window is closed on the side of not repeating.
  if (input.documentId) await stampDocumentDelivered(deps, input);
  const sent = await send({ userId: input.userId, text });
  if (!sent.delivered) {
    await releaseDelivery(deps, key);
    if (input.documentId) await clearDocumentDelivered(deps, input);
    return { delivered: false, reason: sent.reason ?? "push_failed", messageId: written.messageId };
  }
  log({ event: "summary_delivered", job_id: input.jobId, key, written: written.written, document_id: input.documentId ?? null });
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
