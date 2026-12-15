// supabase/functions/_shared/document_summary_job.ts
//
// A book, summarised the way he asked for it: split, summarised part by part, joined.
//
// A file arriving is not a request to read it. The turn that carried it offered what to do with it,
// and this is the half that runs once he has chosen. It reads the parts the store already keeps,
// walks them in order, and feeds each part to the model together with the summary so far, so nothing
// depends on holding the whole book in one context. The result goes back as a second message, once.
//
// Three rules it keeps:
//   - it resumes: the summary and the part it reached are written after every part, so a job that
//     dies is a job that continues, not one that starts over and pays for the same pages twice;
//   - it says where it stopped: a half-done summary is spoken as a half-done summary, never as
//     silence and never as a finished one;
//   - it never throws out of the runner: a job that dies without words is the defect.

import { readDocumentParts, recentDocumentId } from "./document_store.ts";
import type { DocumentPart } from "./document_parts.ts";

export interface DocumentSummaryJobRow {
  id: string;
  user_id: string;
  job_type: string;
  payload: Record<string, unknown> | null;
  attempt_count?: number;
}

export interface DocumentSummaryProgress {
  parts_done: number;
  summary: string;
}

export interface DocumentSummaryDeps {
  /** A client with `from()`, service role: the same one the router stores documents with. */
  client: any;
  /** One model call. Injected, so the walk is testable without a provider. */
  complete: (messages: { role: "system" | "user"; content: string }[], options: { maxTokens: number }) => Promise<string>;
  /** Ends the job in the queue, with the settlement the caller owns. */
  finish: (input: {
    status: "completed" | "failed" | "cancelled";
    result?: Record<string, unknown>;
    errorCode?: string;
    errorMessage?: string;
  }) => Promise<boolean>;
  /** Writes the resume point on the job row. Called after every part. */
  saveProgress: (progress: DocumentSummaryProgress) => Promise<void>;
  /** The second message, delivered once by the caller's claim. */
  deliver: (text: string) => Promise<{ delivered: boolean; messageId?: string | null; reason?: string }>;
  log?: (event: Record<string, unknown>) => void;
}

export interface DocumentSummaryRun {
  status: "completed" | "failed";
  delivered: boolean;
  partsDone: number;
  partsTotal: number;
  messageId?: string | null;
  reason?: string;
}

/** How long the rolling summary may get. A summary that grows like the book is the book. */
export const SUMMARY_CHARS = 2400;
/** What one part's answer may cost. A part is 1,200 characters; its summary is not longer. */
const PART_MAX_TOKENS = 500;

const SUMMARIZER_SYSTEM = `انت تلخص كتابًا عربيًا جزءًا جزءًا. هتوصلك الأجزاء بالترتيب، ومع كل جزء الملخص المتراكم لحد دلوقتي. اكتب الملخص المتراكم الجديد: أهم ما في الكتاب من أول جزء لحد الجزء ده، في حدود ٢٠٠ كلمة، بجمل قصيرة، من غير مقدمات ولا كلام عن نفسك. لو الجزء فيه تفاصيل مش مهمة، سيبها.`;

/**
 * The rolling summary after one more part.
 *
 * The summary so far is handed in, the part is added, and what comes back is the new summary. A part
 * that produced nothing keeps the summary it had: losing the earlier parts to save one is the one
 * failure that would make the whole loop worthless.
 */
export function nextSummary(
  summarySoFar: string,
  part: DocumentPart,
  partNumber: number,
  partCount: number,
): { role: "system" | "user"; content: string }[] {
  const previous = summarySoFar.trim();
  return [
    { role: "system", content: SUMMARIZER_SYSTEM },
    {
      role: "user",
      content: `الملخص المتراكم لحد دلوقتي:\n${previous || "(لسه مفيش، ده أول جزء)"}\n\nالجزء ${partNumber} من ${partCount} — ${part.label}:\n${part.text}`,
    },
  ];
}

function trimSummary(summary: string): string {
  const text = summary.trim();
  return text.length <= SUMMARY_CHARS ? text : text.slice(-SUMMARY_CHARS);
}

/** What he reads when the job stopped before the end. It says where, in his language, and offers the rest. */
export function partialSummaryText(summary: string, partsDone: number, partsTotal: number): string {
  const done = summary.trim();
  if (!done) return `وقفت وأنا بقرا الملف قبل ما أخلص أول جزء (${partsDone} من ${partsTotal}). جرّب تاني وأنا أكمل.`;
  return `${done}\n\n(وقفت عند الجزء ${partsDone} من ${partsTotal}. لو تحب أكمل من هنا، قوللي.)`;
}

/** Nothing to summarise: the file is not this account's, or it was not kept. */
export const NO_DOCUMENT_SENTENCE = "الملف ده مش موجود عندي دلوقتي، فمش قادرة ألخصه. ابعتلي الملف تاني وأنا أقراه.";

/**
 * Runs the summary and answers it.
 *
 * Never throws: every way out of here either delivers the summary or says where it stopped.
 */
export async function runDocumentSummaryJob(
  deps: DocumentSummaryDeps,
  job: DocumentSummaryJobRow,
): Promise<DocumentSummaryRun> {
  const log = deps.log ??
    ((event: Record<string, unknown>) => console.log(JSON.stringify({ fn: "document_summary_job", ...event })));
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  const documentId = typeof payload.document_id === "string" ? payload.document_id : "";
  const progress = (payload.progress ?? {}) as Partial<DocumentSummaryProgress>;
  const startAt = Number(progress.parts_done ?? 0) || 0;
  let summary = typeof progress.summary === "string" ? progress.summary : "";

  const parts = documentId
    ? await readDocumentParts(deps.client, { userId: job.user_id, documentId }).catch(() => [])
    : [];
  if (parts.length === 0) {
    const spoken = await deps.deliver(NO_DOCUMENT_SENTENCE);
    log({ event: "no_document", job_id: job.id, document_id: documentId });
    await deps.finish({ status: "failed", errorCode: "document_not_found", errorMessage: "The document has no parts for this account." });
    return { status: "failed", delivered: spoken.delivered, partsDone: 0, partsTotal: 0, reason: "document_not_found" };
  }

  let done = Math.min(startAt, parts.length);
  for (let index = done; index < parts.length; index++) {
    const part = parts[index];
    let answer = "";
    try {
      answer = await deps.complete(
        nextSummary(summary, part, index + 1, parts.length),
        { maxTokens: PART_MAX_TOKENS },
      );
    } catch (error) {
      // The part that broke is named by number, and the summary so far is kept: the next run starts
      // at this part, not at page one.
      log({ event: "part_failed", job_id: job.id, part: index + 1, reason: (error as Error)?.name ?? "error" });
      const spoken = await deps.deliver(partialSummaryText(summary, done, parts.length));
      await deps.finish({
        status: "failed",
        result: { parts_done: done, parts_total: parts.length, summary },
        errorCode: "part_failed",
        errorMessage: `Part ${index + 1} did not answer.`,
      });
      return {
        status: "failed",
        delivered: spoken.delivered,
        partsDone: done,
        partsTotal: parts.length,
        reason: "part_failed",
      };
    }
    // A part that came back empty keeps the summary it had, and still counts as read: the loop must
    // not stall on the same page for ever.
    if (answer.trim()) summary = trimSummary(answer);
    done = index + 1;
    await deps.saveProgress({ parts_done: done, summary }).catch((error) => {
      log({ event: "progress_not_saved", job_id: job.id, part: done, reason: (error as Error)?.message ?? "error" });
    });
  }

  const spoken = await deps.deliver(summary);
  log({ event: "summary_answered", job_id: job.id, parts: parts.length, delivered: spoken.delivered });
  await deps.finish({
    status: "completed",
    result: { parts_done: done, parts_total: parts.length, delivered: spoken.delivered, message_id: spoken.messageId ?? null },
  });
  return {
    status: "completed",
    delivered: spoken.delivered,
    partsDone: done,
    partsTotal: parts.length,
    messageId: spoken.messageId ?? null,
    reason: spoken.reason,
  };
}

/**
 * The newest document handle in a conversation, or null.
 *
 * The handle is put in the conversation by the turn that carried the file, so the work block does not
 * need a second decision about what kind of work this is: the model decided to work, and the file in
 * the conversation decides the shape of the work.
 */
export async function documentIdForConversation(
  client: any,
  conversationId: string,
  limit = 12,
): Promise<string | null> {
  if (!conversationId) return null;
  try {
    const { data, error } = await client
      .from("suly_messages")
      .select("content")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error || !Array.isArray(data)) return null;
    return recentDocumentId(data.map((row: { content?: unknown }) => String(row.content ?? "")).join("\n"));
  } catch {
    return null;
  }
}

/**
 * One model call, over the same key the chat lane uses.
 *
 * The chat lane resolves its key privately inside the telegram function; a job runs in the worker,
 * which cannot import that function's module graph without pulling Telegram in with it. This is the
 * same two reads and the same POST, kept here so the job owns no secret of its own.
 */
export async function providerComplete(options: {
  supabaseUrl: string;
  serviceRoleKey: string;
  providerId: number;
  model: string;
  fetchImpl?: typeof fetch;
}): Promise<(messages: { role: "system" | "user"; content: string }[], call: { maxTokens: number }) => Promise<string>> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers = {
    apikey: options.serviceRoleKey,
    Authorization: `Bearer ${options.serviceRoleKey}`,
    "Content-Type": "application/json",
  };
  let cached: { key: string; endpoint: string } | null = null;
  const resolve = async () => {
    if (cached) return cached;
    const keyResponse = await fetchImpl(`${options.supabaseUrl}/rest/v1/rpc/suly_service_get_active_provider_key`, {
      method: "POST",
      headers,
      body: JSON.stringify({ p_provider_id: options.providerId, p_model_identifier: options.model }),
    });
    if (!keyResponse.ok) return null;
    const rows = await keyResponse.json().catch(() => []);
    const row = Array.isArray(rows) ? rows[0] : rows;
    const key = typeof row?.api_key === "string" ? row.api_key : "";
    if (!key) return null;
    let endpoint = "https://tokenharbor.ai/v1/chat/completions";
    const providerResponse = await fetchImpl(
      `${options.supabaseUrl}/rest/v1/ai_providers?id=eq.${options.providerId}&select=base_url`,
      { headers },
    );
    if (providerResponse.ok) {
      const providers = await providerResponse.json().catch(() => []);
      const base = Array.isArray(providers) ? providers[0]?.base_url : null;
      if (typeof base === "string" && base.trim()) endpoint = `${base.trim().replace(/\/+$/, "")}/chat/completions`;
    }
    cached = { key, endpoint };
    return cached;
  };
  return async (messages, call) => {
    const resolved = await resolve();
    if (!resolved) throw new Error("no_provider_key");
    const response = await fetchImpl(resolved.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${resolved.key}` },
      body: JSON.stringify({
        model: options.model,
        messages,
        temperature: 0.2,
        max_tokens: call.maxTokens,
        stream: false,
      }),
    });
    if (!response.ok) throw new Error(`provider_http_${response.status}`);
    const payload = await response.json().catch(() => ({}));
    const content = payload?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) throw new Error("empty_answer");
    return content.trim();
  };
}
