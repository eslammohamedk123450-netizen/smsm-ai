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
    /** `partial` is delivered-and-not-finished, which is not a failure. */
    status: "completed" | "failed" | "cancelled" | "partial" | "duplicate";
    result?: Record<string, unknown>;
    errorCode?: string;
    errorMessage?: string;
  }) => Promise<boolean>;
  /** Writes the resume point on the job row. Called after every part. */
  saveProgress: (progress: DocumentSummaryProgress) => Promise<void>;
  /** Extends the lease while the book is being read. A long book must not outlive its claim. */
  heartbeat?: () => Promise<void>;
  /**
   * How long this run may take before it stops and lets the next claim continue.
   *
   * A 379-part book cannot be summarised inside one lease, and pretending otherwise is how the
   * first run died: the lease expired mid-read and nothing had been written down yet. The run now
   * stops itself while the lease is still valid, with its progress saved.
   */
  budgetMs?: number;
  /** The second message, delivered once by the caller's claim. */
  deliver: (text: string) => Promise<{ delivered: boolean; messageId?: string | null; reason?: string }>;
  /**
   * The file itself, opened for page reads. Present when the conversation carries a file id: then the
   * job reads the whole book, not only the part the turn could carry.
   */
  pages?: PageSource | null;
  log?: (event: Record<string, unknown>) => void;
}

export interface DocumentSummaryRun {
  status: "completed" | "failed" | "partial";
  delivered: boolean;
  partsDone: number;
  partsTotal: number;
  messageId?: string | null;
  reason?: string;
}

/** How many pages one batch carries. One call per batch, so a book is a loop, not one context. */
export const PAGES_PER_BATCH = 10;

/** A book read page by page, so the job can read what the turn did not. */
export interface PageSource {
  totalPages: number;
  readPages(from: number, to: number): Promise<{ text: string; pages: number[] } | null>;
}

/** How long the rolling summary may get. A summary that grows like the book is the book. */
export const SUMMARY_CHARS = 2400;
/** What one part's answer may cost. A part is 1,200 characters; its summary is not longer. */
const PART_MAX_TOKENS = 500;

const SUMMARIZER_SYSTEM = `انت بتلخص كتابًا عربيًا جزءًا جزءًا، وبترد على صاحبه. هتوصلك الأجزاء بالترتيب، ومع كل جزء الملخص المتراكم لحد دلوقتي. اكتب الملخص المتراكم الجديد: أهم ما في الكتاب من أول جزء لحد الجزء ده، في حدود ٢٠٠ كلمة، بجمل قصيرة، من غير مقدمات ولا كلام عن نفسك. اكتب بالعامية المصرية زي ما بتتكلمي معاه، مش بالفصحى. لو الجزء فيه تفاصيل مش مهمة، سيبها. ومتطلبيش منه يبعت الملف ولا لينك: الملف موجود عندك، ولو حاجة مش واضحة قوللي إنها مش واضحة.`;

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

/**
 * What the summary covers, said plainly and at the end of it.
 *
 * A summary of the first two hundred pages of a five-hundred-page book is not a summary of the book,
 * and it must not read like one. When every page was read, it says so; when something could not be
 * read, it names the pages that are missing.
 */
export function coverageLine(input: { totalPages: number; coveredThrough: number; missing?: number[] }): string {
  const total = Number(input.totalPages ?? 0);
  if (total <= 0) return "";
  const through = Math.max(0, Number(input.coveredThrough ?? 0));
  const missing = (input.missing ?? []).filter((page) => Number.isFinite(page));
  if (through >= total && missing.length === 0) return `(الملخص ده بيغطي الكتاب كله — ${total} صفحة.)`;
  const gaps = missing.length > 0 ? ` — الصفحات ${missing.slice(0, 5).join("، ")}${missing.length > 5 ? " وغيرها" : ""} مش مقروءة` : "";
  return `(الملخص ده بيغطي من صفحة 1 لصفحة ${through} من ${total}${gaps}.)`;
}

/**
 * The file is there and the reader failed.
 *
 * It says what happened and never asks him for a link or for the file again: he sent it, it is in
 * the conversation, and the failure is ours. Asking for a link to a file already sent is the exact
 * answer that made him angry.
 */
export const NO_DOCUMENT_SENTENCE =
  "الملف اللي بعتّه وصل، بس مش قادرة أفتحه من هنا عشان ألخصه. المشكلة عندي مش عندك، وهحاول تاني.";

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

  // The book itself, when the caller could open the file: the turn read what one message could carry,
  // and this reads the rest. Every batch is summarised against the summary so far, so nothing depends
  // on holding the book in one context, and the coverage line says what was actually read.
  if (deps.pages && deps.pages.totalPages > 0) {
    const totalPages = deps.pages.totalPages;
    let coveredThrough = Math.min(startAt, totalPages);
    const missing: number[] = [];
    const startedAt = Date.now();
    const budget = deps.budgetMs ?? 150_000;
    // The checkpoint is written before the first batch, so a run that dies on its very first call
    // still leaves the resume point behind it instead of starting from nothing.
    await deps.saveProgress({ parts_done: coveredThrough, summary }).catch(() => {});
    for (let from = coveredThrough + 1; from <= totalPages; from += PAGES_PER_BATCH) {
      // Out of time before the lease is: stop here, with progress saved, and let the next claim
      // carry on from this page. A run that is cut short is not a failure, it is a pause.
      if (Date.now() - startedAt > budget) {
        log({ event: "paused_for_next_claim", job_id: job.id, covered_through: coveredThrough, pages_total: totalPages });
        return {
          status: "failed",
          delivered: false,
          partsDone: coveredThrough,
          partsTotal: totalPages,
          reason: "resume_later",
        };
      }
      await deps.heartbeat?.().catch(() => {});
      const to = Math.min(totalPages, from + PAGES_PER_BATCH - 1);
      let batch: { text: string; pages: number[] } | null = null;
      try {
        batch = await deps.pages.readPages(from, to);
      } catch (error) {
        log({ event: "batch_failed", job_id: job.id, from, to, reason: (error as Error)?.name ?? "error", message: (error as Error)?.message ?? String(error) });
        batch = null;
      }
      if (!batch) {
        // A range that would not open is named as missing rather than summarised as if it were empty.
        for (let page = from; page <= to; page++) missing.push(page);
        coveredThrough = to;
        await deps.saveProgress({ parts_done: coveredThrough, summary }).catch(() => {});
        continue;
      }
      try {
        const answer = await deps.complete(
          nextSummary(summary, { id: `p${from}`, label: `صفحات ${from}-${to}`, text: batch.text }, 1, 1),
          { maxTokens: PART_MAX_TOKENS },
        );
        if (answer.trim()) summary = trimSummary(answer);
      } catch (error) {
        // The class, not just the name. Every failure providerComplete can throw is a plain Error, so
        // a rejected key, a provider 4xx/5xx and an empty 200 all logged as "Error" - which is why
        // 15 Dec's part failure took an hour to reach a maybe. The message carries the class.
        log({
          event: "batch_summary_failed",
          job_id: job.id,
          from,
          to,
          reason: (error as Error)?.name ?? "error",
          message: (error as Error)?.message ?? String(error),
        });
        const spoken = await deps.deliver(`${summary}\n\n${coverageLine({ totalPages, coveredThrough: from - 1, missing })}`);
        // What he received decides the row. A summary that reached him and stopped at a checkpoint is
        // `partial` with the coverage it reached; `failed` is reserved for a run where nothing reached
        // him. On 15 Dec both rows said failed one second after the message arrived.
        await deps.finish({
          status: spoken.delivered ? "partial" : "failed",
          result: {
            covered_through: from - 1,
            pages_total: totalPages,
            summary,
            coverage: { covered_through: from - 1, total_pages: totalPages, delivered_message_id: spoken.messageId ?? null },
          },
          errorCode: "batch_summary_failed",
          errorMessage: `Pages ${from}-${to} were not summarised.`,
        });
        return { status: spoken.delivered ? "partial" : "failed", delivered: spoken.delivered, partsDone: from - 1, partsTotal: totalPages, reason: "batch_summary_failed" };
      }
      coveredThrough = to;
      await deps.saveProgress({ parts_done: coveredThrough, summary }).catch(() => {});
    }
    const spoken = await deps.deliver(`${summary}\n\n${coverageLine({ totalPages, coveredThrough, missing })}`);
    log({ event: "book_answered", job_id: job.id, pages_total: totalPages, covered_through: coveredThrough, missing: missing.length });
    await deps.finish({
      status: "completed",
      result: { covered_through: coveredThrough, pages_total: totalPages, delivered: spoken.delivered, message_id: spoken.messageId ?? null },
    });
    return {
      status: "completed",
      delivered: spoken.delivered,
      partsDone: coveredThrough,
      partsTotal: totalPages,
      messageId: spoken.messageId ?? null,
      reason: spoken.reason,
    };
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
      log({ event: "part_failed", job_id: job.id, part: index + 1, reason: (error as Error)?.name ?? "error", message: (error as Error)?.message ?? String(error) });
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

/** The newest Telegram file handle in a conversation, or null. */
export async function telegramFileIdForConversation(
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
    const text = data.map((row: { content?: unknown }) => String(row.content ?? "")).join("\n");
    const ids = [...text.matchAll(/tg-file:([A-Za-z0-9_:-]+)/gu)].map((match) => match[1]);
    return ids.length > 0 ? ids[ids.length - 1] : null;
  } catch {
    return null;
  }
}

/** The file's bytes, from Telegram, for the job that reads the pages the turn could not carry. */
export async function downloadTelegramFile(options: {
  botToken: string;
  fileId: string;
  fetchImpl?: typeof fetch;
}): Promise<Uint8Array | null> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const base = `https://api.telegram.org/bot${options.botToken}`;
  try {
    const info = await fetchImpl(`${base}/getFile`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ file_id: options.fileId }),
    });
    if (!info.ok) return null;
    const payload = await info.json().catch(() => ({}));
    const path = payload?.result?.file_path;
    if (typeof path !== "string" || !path) return null;
    const file = await fetchImpl(`${base}/file/bot${options.botToken}/${path}`);
    if (!file.ok) return null;
    return new Uint8Array(await file.arrayBuffer());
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
/**
 * One model call, over the same key the chat lane uses.
 *
 * The chat lane resolves its key privately inside the telegram function; a job runs in the worker,
 * which cannot import that function's module graph without pulling Telegram in with it. This is the
 * same two reads and the same POST, kept here so the job owns no secret of its own.
 */
/**
 * The approved model order, in his words: luna, then deepseek, then gemini-3.5-flash-lite, then agnes.
 *
 * The document job and the memory judgement used to name luna and only luna. On 15 Dec that key hit
 * its spending limit and the whole product stopped summarising and stopped remembering: a 402 is not
 * a bad book and not a bad turn, it is one provider with no credit left, and there is an approved
 * order to move along. The chat path has walked this order since 15 Dec; the jobs now walk it too.
 */
export const APPROVED_MODEL_CHAIN: readonly { providerId: number; model: string }[] = [
  { providerId: 9, model: "gpt-6-luna" },
  { providerId: 8, model: "deepseek-v4-flash:free" },
  { providerId: 2, model: "gemini-3.5-flash-lite" },
  { providerId: 3, model: "agnes-3.0-flash" },
];

/**
 * One complete that walks the approved order.
 *
 * A provider that refuses, is out of credit, or cannot be reached is capacity, not a verdict on the
 * work: the next model in the order is asked. Only when the order is exhausted does the failure
 * leave this function, so the caller's own retry still has something to classify.
 */
export async function providerCompleteChain(options: {
  supabaseUrl: string;
  serviceRoleKey: string;
  fetchImpl?: typeof fetch;
  chain?: readonly { providerId: number; model: string }[];
}): Promise<(messages: { role: "system" | "user"; content: string }[], call: { maxTokens: number }) => Promise<string>> {
  const chain = options.chain ?? APPROVED_MODEL_CHAIN;
  const completes = await Promise.all(
    chain.map((model) =>
      providerComplete({
        supabaseUrl: options.supabaseUrl,
        serviceRoleKey: options.serviceRoleKey,
        fetchImpl: options.fetchImpl,
        providerId: model.providerId,
        model: model.model,
      })
    ),
  );
  return async (messages, call) => {
    let lastError: unknown = null;
    for (const complete of completes) {
      try {
        return await complete(messages, call);
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error("all_models_exhausted");
  };
}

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
