/**
 * Storing the answer the person just read.
 *
 * The answer is streamed to him before this runs, so a failed write does not make the answer
 * disappear from the screen; it disappears the next time the conversation is loaded. That is the
 * one thing this module exists to make rare: a transient write failure gets one more attempt
 * before the answer is left unstored, and a turn whose answer could not be stored says so in the
 * log under a name an operator can count.
 *
 * Nothing here talks to the person. What he is told when his answer was not stored is decided by
 * the client, in his own words.
 */

import { filterModelMentions } from "../../_shared/identity_filter.ts";
import { IDENTITY_ANSWER_TEXT } from "../../_shared/identity_context.ts";

export interface AssistantStoreOptions {
  /** The last gate before storage, injectable so a test does not need the whole identity layer. */
  sanitize?: (content: string) => string;
  log?: (event: Record<string, unknown>) => void;
  sleep?: (milliseconds: number) => Promise<void>;
}

function describe(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string") {
    return String((error as { message: string }).message);
  }
  return String(error);
}

/**
 * Store one assistant message for a request, and return its id.
 *
 * Null means the answer is not in the conversation. The upsert is keyed on the request id, so
 * repeating it is safe: the retry cannot create a second copy of the same answer.
 */
export async function persistAssistantText(
  supabase: any,
  conversationId: string | null,
  userId: string,
  requestId: string,
  modelId: number | null,
  content: string,
  options: AssistantStoreOptions = {},
): Promise<string | null> {
  if (!conversationId || !content) return null;
  const sanitize = options.sanitize ?? ((text: string) => filterModelMentions(text, IDENTITY_ANSWER_TEXT).text);
  const log = options.log ?? ((event: Record<string, unknown>) => console.log(JSON.stringify({ fn: "ai-router", ...event })));
  const sleep = options.sleep ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  // The last gate before anything is stored: a reply that names a model or the company behind it
  // never reaches the conversation.
  const stored = sanitize(content);

  let lastError = "";
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const { data, error } = await supabase.from("suly_messages").upsert({
      request_id: requestId,
      conversation_id: conversationId,
      user_id: userId,
      model_id: modelId,
      role: "assistant",
      content: stored,
      tokens_used: Math.ceil(stored.length / 4),
    }, { onConflict: "request_id", ignoreDuplicates: true }).select("id").maybeSingle();
    if (typeof data?.id === "string") return data.id;
    if (!error) break;
    lastError = describe(error);
    console.error("Could not save assistant message:", lastError);
    if (attempt === 1) await sleep(150);
  }

  // The row may already exist from an earlier attempt on the same request id.
  const { data: existing, error: lookupError } = await supabase.from("suly_messages")
    .select("id").eq("request_id", requestId).eq("user_id", userId).eq("role", "assistant").maybeSingle();
  if (lookupError) console.error("Could not recover assistant message:", describe(lookupError));
  if (typeof existing?.id === "string") return existing.id;

  // The answer was shown and is not in the conversation. One line, so a later count of lost
  // answers is possible without reading the console of the turn that lost it.
  log({ event: "answer_not_saved", request_id: requestId, error: lastError || null });
  return null;
}
