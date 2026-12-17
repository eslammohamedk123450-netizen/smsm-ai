// supabase/functions/_shared/document_summary_runner.ts
//
// The one place a queued summary job is run, whichever runtime claimed it.
//
// Two things can claim a document_summary job: the worker, woken by the channel, and the scheduler
// tick, which carries anything the wake did not. Both must run it the same way - the same split, the
// same ten-at-a-time claims, the same single delivery - or the book is read twice with two different
// shapes. So the body lives here and both callers pass their own finish and heartbeat.
//
// The job is the umbrella: it carries the conversation the answer belongs in, the document, and how
// many times the book has been handed back. The parts are the work, and they are claimed by anyone.

import { readDocumentParts } from "./document_store.ts";
import { laneComplete } from "./model_lanes.ts";
import { deliverSummaryOnce } from "./summary_delivery.ts";
import {
  downloadTelegramFile,
  NO_DOCUMENT_SENTENCE,
  telegramFileIdForConversation,
} from "./document_summary_job.ts";
import { openPdfPages } from "./media_content.ts";
import {
  readStoredSummary,
  releaseJob,
  runDocumentSummaryParts,
  storeSummary,
  type PartRunResult,
  type UnitSource,
} from "./document_summary_parts.ts";

export interface QueuedSummaryJob {
  id: string;
  user_id: string;
  payload: Record<string, unknown> | null;
  attempt_count?: number;
}

export interface QueuedSummaryDeps {
  /** Service role: the parts table is closed to clients. */
  client: any;
  supabaseUrl: string;
  serviceRoleKey: string;
  botToken: string | null;
  /** Required: this path downloads the file and reads the lane. */
  fetchImpl: typeof fetch;
  /** The identity that will hold the parts it claims. */
  workerId: string;
  job: QueuedSummaryJob;
  /** The document this job is about, already resolved by the caller. */
  documentId: string | null;
  /** Ends the job in the queue, with the settlement the caller owns. */
  finishJob: (
    input:
      | { status: "completed"; result: { delivered: true } & Record<string, unknown>; errorCode?: string; errorMessage?: string }
      | { status: "failed" | "partial" | "duplicate"; result?: Record<string, unknown>; errorCode?: string; errorMessage?: string },
  ) => Promise<boolean>;
  /** Renews the umbrella's lease while parts are read. */
  heartbeat?: () => Promise<void>;
  budgetMs?: number;
  concurrency?: number;
  log?: (event: Record<string, unknown>) => void;
}

/** How many times a book may be handed back before it is spoken as it stands. */
function pausesOf(payload: Record<string, unknown>): number {
  const progress = (payload.progress ?? {}) as Record<string, unknown>;
  return Math.max(0, Math.floor(Number(progress.pauses ?? 0) || 0));
}

/**
 * Where the ranges come from: the file's pages when the file opened, the stored parts otherwise.
 *
 * The second is not a lesser path - it is the one the live book needed. A file that never opened
 * still has its text stored in parts, and reading them twenty at a time, ten parts at once, is what
 * turns "I stopped at part 18 of 379" into one summary of the book.
 */
export async function unitSourceFor(input: {
  documentId: string;
  userId: string;
  fileId: string | null;
  botToken: string | null;
  client: any;
  /** Required: the runner downloads the file and reads the lane, and neither may fall back to the
   * global fetch. */
  fetchImpl: typeof fetch;
  log?: (event: Record<string, unknown>) => void;
}): Promise<UnitSource | null> {
  if (input.fileId && input.botToken) {
    const bytes = await downloadTelegramFile({
      botToken: input.botToken,
      fileId: input.fileId,
      fetchImpl: input.fetchImpl,
    }).catch(() => null);
    if (bytes) {
      const pages = await openPdfPages(bytes).catch(() => null);
      if (pages && pages.totalPages > 0) {
        return {
          unit: "page",
          totalUnits: pages.totalPages,
          read: (from, to) => pages.readPages(from, to),
        };
      }
    }
    input.log?.({ event: "file_not_opened", file_id: input.fileId });
  }
  if (!input.documentId) return null;
  const parts = await readDocumentParts(input.client, { userId: input.userId, documentId: input.documentId })
    .catch(() => []);
  if (!parts.length) return null;
  return {
    unit: "part",
    totalUnits: parts.length,
    read: (from, to) => {
      const slice = parts.slice(Math.max(0, from - 1), Math.max(0, to));
      if (!slice.length) return Promise.resolve(null);
      return Promise.resolve({ text: slice.map((part) => `[${part.label}]\n${part.text}`).join("\n\n") });
    },
  };
}

/**
 * Runs one queued summary and answers it.
 *
 * Never throws: the caller's job is either finished, or released back into the queue with what it has
 * already read written down.
 */
export async function runQueuedDocumentSummary(deps: QueuedSummaryDeps): Promise<PartRunResult> {
  const log = deps.log ?? ((event: Record<string, unknown>) => console.log(JSON.stringify({ fn: "document_summary_runner", ...event })));
  const payload = (deps.job.payload ?? {}) as Record<string, unknown>;
  const conversationId = typeof payload.conversation_id === "string" ? payload.conversation_id : null;
  const documentId = deps.documentId ?? (typeof payload.document_id === "string" ? payload.document_id : null);
  const carriedFileId = typeof payload.file_id === "string" ? payload.file_id : null;
  const userMessageId = typeof payload.user_message_id === "string" ? payload.user_message_id : null;
  const fileId = carriedFileId ?? await telegramFileIdForConversation(deps.client, conversationId ?? "").catch(() => null);

  const source = await unitSourceFor({
    documentId: documentId ?? "",
    userId: deps.job.user_id,
    fileId,
    botToken: deps.botToken,
    client: deps.client,
    fetchImpl: deps.fetchImpl,
    log,
  });

  // The turn owns the message, and the claim is taken before anything is pushed: the two summaries he
  // received a minute apart went out with no delivery row between them. `deliverSummaryOnce` claims
  // the turn, writes the row once and then pushes; a second job on the same turn delivers nothing.
  const deliver = (text: string) =>
    deliverSummaryOnce(
      { client: deps.client, botToken: deps.botToken, log },
      {
        userId: deps.job.user_id,
        conversationId,
        jobId: deps.job.id,
        userMessageId,
        // The document, so the claim and the delivered mark live on it rather than on the turn.
        documentId,
        text,
      },
    );

  const result = await runDocumentSummaryParts(
    {
      client: deps.client,
      workerId: deps.workerId,
      // The document lane, read from the one table: gemini-3.5-flash first, and a refusal moves along
      // the lane's own order. No provider id is named here, which is what the pinned provider 9 cost
      // us when that key passed its spending limit.
      complete: await laneComplete({
        supabaseUrl: deps.supabaseUrl,
        serviceRoleKey: deps.serviceRoleKey,
        lane: "document",
        fetchImpl: deps.fetchImpl,
        log: (event) => console.log(JSON.stringify({ fn: "agent-task-worker", job_id: deps.job.id, ...event })),
      }),
      source,
      deliver,
      finishJob: deps.finishJob,
      heartbeat: deps.heartbeat,
      storedSummary: documentId
        ? () => readStoredSummary(deps.client, { documentId, userId: deps.job.user_id, partsTotal: 0 })
        : undefined,
      saveSummary: documentId
        ? (summary, info) =>
          storeSummary(deps.client, {
            documentId,
            userId: deps.job.user_id,
            summary,
            partsTotal: info.partsTotal,
            partsDone: info.partsDone,
            unread: [],
          }).then(() => undefined)
        : undefined,
      budgetMs: deps.budgetMs ?? 150_000,
      concurrency: deps.concurrency,
      log,
    },
    {
      userId: deps.job.user_id,
      documentId: documentId ?? "",
      jobId: deps.job.id,
      conversationId,
      pauses: pausesOf(payload),
    },
  );

  if (result.status === "paused") {
    // Written before the release, so the next claim knows how many times this book has come back.
    await deps.client
      .from("agent_task_jobs")
      .update({
        payload: {
          ...payload,
          progress: {
            pauses: pausesOf(payload) + 1,
            parts_done: result.partsDone,
            parts_total: result.partsTotal,
          },
        },
      })
      .eq("id", deps.job.id)
      .then(() => undefined)
      .catch(() => undefined);
    const released = await releaseJob(deps.client, { jobId: deps.job.id, workerId: deps.workerId, availableInSeconds: 5 });
    log({ event: "book_released", job_id: deps.job.id, parts_done: result.partsDone, released });
  }
  return result;
}

export { NO_DOCUMENT_SENTENCE };
