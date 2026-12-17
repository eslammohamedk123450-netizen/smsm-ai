// supabase/functions/_shared/document_summary_parts.ts
//
// A book read in parts, by parts, at the same time.
//
// The chain that came before this walked the book in order: one worker, one summary carried forward,
// every batch waiting for the one before it. It worked and it was the wrong shape - a long book
// outlives one lease, a run that dies takes the whole book back to page one, and a batch that fails
// ends the book at whatever part it reached with an offer to continue. Here the split is a table
// (document_summary_parts), a part is the unit of work, and any number of workers read different
// parts at once. The book is merged once, at the end, and delivered as one message.
//
// A range is a range in whatever unit the document has: `page` when the file opened and the pages can
// be read, `part` when the text was stored in parts and the file itself never opened. The live book
// that stopped at part 18 of 379 is the second kind - its 379 stored parts are the only thing anyone
// has of it - so the same table, the same claim and the same merge carry both.
//
// Four rules this keeps, each tested by name in document_summary_parts_test.ts:
//   - the split is fixed before anything is read, and the ranges never depend on how far a run got;
//   - one owner per part at any instant: the claim is `for update skip locked`, so two workers cannot
//     hold the same range, and a part that dies is claimable when its own lease lapses;
//   - a part that dies never blocks the book: it is retried up to its attempt cap, and past it the
//     range is named as unread in the coverage line instead of being summarised as if it were empty;
//   - the message is written once, through the job's own request id, so two merges cannot both speak.
//
// The words are the model's. Nothing here writes a sentence for her except the two it inherited: the
// sentence for a file that could not be opened, and the coverage line that says what was read.

import { NO_DOCUMENT_SENTENCE } from "./document_summary_job.ts";
import { stripCopiedInstruction } from "./instruction_copy.ts";

/** Twenty units is the smallest worth a model call. */
export const MIN_UNITS_PER_PART = 20;
/** The most parts a merge tree can hold without the tiers getting silly. */
export const MAX_PARTS = 120;
/** A part's lease. Short on purpose: a dead part is retried in a minute and a half, not in three. */
export const PART_LEASE_SECONDS = 90;
/** How many parts one run reads at once. Each one is a separate claim and a separate owner. */
export const PART_CONCURRENCY = 10;
/** How many times a part may be handed out before its range is reported as unread. */
export const PART_MAX_ATTEMPTS = 3;
/** What one part's answer may cost. */
export const PART_MAX_TOKENS = 500;
/** A part's summary is not longer than the part it summarises. */
export const PART_SUMMARY_CHARS = 1600;
/** Summaries merged per call. A hundred part-summaries merge in three rounds of this. */
export const MERGE_TIER_SIZE = 10;
const MERGE_MAX_TOKENS = 900;
const MERGE_MAX_ROUNDS = 4;
/** How many times a run may hand the book back before it speaks what it has. */
export const MAX_PAUSES = 20;
/** How many times one part is re-asked when the provider says it is at capacity. */
export const CAPACITY_RETRIES = 4;
/** How long to wait before re-asking, by attempt. The provider is asking for time, so give it time. */
export const CAPACITY_BACKOFF_MS = [500, 1500, 4000, 8000];

/**
 * Why a model call failed, as far as the error can say.
 *
 * This exists because "Error" was the only thing the log ever said: a rate limit, an auth failure and
 * a bad answer all arrived as the same word, so nothing could tell a provider at capacity from a book
 * that will never summarise. A capacity answer is not a failed part - it is the provider asking for
 * time, and the part is re-asked rather than written off.
 */
export type ProviderFailure = "capacity" | "auth" | "empty" | "unknown";

export function classifyProviderFailure(error: unknown): ProviderFailure {
  const message = String((error as Error)?.message ?? error ?? "").toLowerCase();
  if (!message) return "unknown";
  if (/(^|[^0-9])(429|500|501|502|503|504|529)([^0-9]|$)|rate.?limit|too many requests|overload|capacity|quota|timeout|timed out|econnreset|network|fetch failed/u.test(message)) {
    return "capacity";
  }
  if (/(^|[^0-9])(401|403)([^0-9]|$)|unauthor|forbidden|no_provider_key|invalid.?key/u.test(message)) return "auth";
  if (message.includes("empty_answer")) return "empty";
  return "unknown";
}

/** What the run does about a provider at capacity: wait, and stop asking ten times at once. */
export interface Throttle {
  /** The concurrency the next claim may use. Never more than the run started with. */
  concurrency(): number;
  /** Called when the provider said it is at capacity: halve, and note that the run must pause. */
  slowDown(): void;
  /** True once the provider has pushed back in this run. */
  throttled(): boolean;
}

/** What a range counts: pages of a file that opened, or parts of text that was stored. */
export type RangeUnit = "page" | "part";

export interface UnitRange {
  from: number;
  to: number;
}

/** Units per part: max(20, ceil(total / 120)). Past ~2,400 units the parts grow instead. */
export function unitsPerPart(totalUnits: number): number {
  const total = Math.floor(Number(totalUnits) || 0);
  if (total <= 0) return MIN_UNITS_PER_PART;
  return Math.max(MIN_UNITS_PER_PART, Math.ceil(total / MAX_PARTS));
}

/**
 * The split, as the seed writes it. Kept here so the ranges are visible to the code that reads the
 * table, and asserted against the SQL in scripts/document_summary_parts_proof.mjs - one formula, two
 * languages, and a proof that they agree.
 */
export function splitUnits(totalUnits: number): UnitRange[] {
  const total = Math.floor(Number(totalUnits) || 0);
  if (total <= 0) return [];
  const per = unitsPerPart(total);
  const count = Math.ceil(total / per);
  const ranges: UnitRange[] = [];
  for (let index = 0; index < count; index += 1) {
    ranges.push({ from: index * per + 1, to: Math.min(total, (index + 1) * per) });
  }
  return ranges;
}

export type PartStatus = "pending" | "running" | "done" | "failed";

export interface PartRow {
  id: string;
  partIndex: number;
  unit: RangeUnit;
  fromUnit: number;
  toUnit: number;
  status: PartStatus;
  summary: string | null;
  attempts: number;
  maxAttempts: number;
  leaseUntil: string | null;
  errorCode: string | null;
}

type Complete = (
  messages: { role: "system" | "user"; content: string }[],
  options: { maxTokens: number },
) => Promise<string>;

/** What one range is read from: the file's pages, or the document's stored parts. */
export interface UnitSource {
  unit: RangeUnit;
  totalUnits: number;
  read(from: number, to: number): Promise<{ text: string } | null>;
}

const PART_SYSTEM = `انت بتلخص كتابًا عربيًا جزءًا جزءًا، وبترد على صاحبه. هيوصلك جزء من الكتاب بمكانه في الملف. اكتب ملخص الجزء ده: أهم اللي فيه، في حدود ٢٠٠ كلمة، بجمل قصيرة، من غير مقدمات ولا كلام عن نفسك. اكتب بالعامية المصرية زي ما بتتكلمي معاه، مش بالفصحى. متقولش رأيك في الكتاب، ومتطلبيش منه حاجة: الملف عندك ومتاح ليك، ومتقوليش عكسه.`;

const MERGE_SYSTEM = `هيوصلك ملخصات أجزاء كتاب واحد بالترتيب، وكل ملخص جنبه مكانه في الملف. اكتب منهم ملخص واحد: أهم اللي في الكتاب، في حدود ٤٠٠ كلمة، بجمل قصيرة، بترتيب الكتاب نفسه، من غير مقدمات ولا كلام عن نفسك، ومن غير ما تذكر إن فيه أجزاء أو أرقام صفحات. اكتب بالعامية المصرية زي ما بتتكلمي معاه. ولو حاجة مش موجودة في الملخصات متقوليش إنك قريتها.`;

function unitWord(unit: RangeUnit): string {
  return unit === "page" ? "صفحة" : "جزء";
}

function rangeLabel(from: number, to: number, unit: RangeUnit): string {
  return unit === "page" ? `صفحات ${from}-${to}` : `الأجزاء ${from}-${to}`;
}

/** The one call that reads a part. It carries the part and nothing else: no chain, no state. */
export function partMessages(range: { fromUnit: number; toUnit: number; unit?: RangeUnit }, text: string) {
  const unit: RangeUnit = range.unit ?? "page";
  return [
    { role: "system" as const, content: PART_SYSTEM },
    {
      role: "user" as const,
      content: `${rangeLabel(range.fromUnit, range.toUnit, unit)} من الكتاب:\n${text}`,
    },
  ];
}

/**
 * What the summary covers, said at the end of it.
 *
 * A book whose middle never opened is not the book, and the line names the ranges that are missing
 * instead of letting the summary read as complete. When everything was read it says so, in the same
 * sentence it has always used for a whole book.
 */
export function partsCoverageLine(input: {
  totalUnits: number;
  unit?: RangeUnit;
  unread: UnitRange[];
}): string {
  const unit: RangeUnit = input.unit ?? "page";
  const word = unitWord(unit);
  const total = Math.max(0, Math.floor(Number(input.totalUnits) || 0));
  if (total <= 0) return "";
  const unread = (input.unread ?? [])
    .filter((range) => Number.isFinite(range.from) && Number.isFinite(range.to) && range.to >= range.from)
    .sort((a, b) => a.from - b.from);
  if (unread.length === 0) return `(الملخص ده بيغطي الكتاب كله — ${total} ${word}.)`;
  const missing = unread.reduce((sum, range) => sum + (range.to - range.from + 1), 0);
  const covered = Math.max(0, total - missing);
  const named = unread
    .slice(0, 4)
    .map((range) => (range.from === range.to ? `${range.from}` : `${range.from}-${range.to}`))
    .join("، ");
  const more = unread.length > 4 ? " وغيرها" : "";
  return `(الملخص ده بيغطي ${covered} ${word} من ${total} — ال${word === "صفحة" ? "صفحات" : "أجزاء"} ${named}${more} مش مقروءة.)`;
}

/**
 * What the coordinator does next, from the table alone.
 *
 * This is the whole of the coordination: there is no in-memory state and no second source of truth,
 * so a worker that dies changes nothing about what the next one decides.
 */
export type PartDecision =
  | { action: "empty" }
  | { action: "claim" }
  | { action: "wait" }
  | { action: "merge"; unread: UnitRange[]; allFailed: boolean };

export function decideNext(rows: PartRow[], now = Date.now()): PartDecision {
  if (!rows.length) return { action: "empty" };
  const unread: UnitRange[] = rows
    .filter((row) => row.status === "failed" && row.attempts >= row.maxAttempts)
    .map((row) => ({ from: row.fromUnit, to: row.toUnit }));
  const claimable = rows.some((row) => {
    if (row.status === "pending") return true;
    if (row.status === "failed") return row.attempts < row.maxAttempts;
    if (row.status === "running") {
      const lease = row.leaseUntil ? Date.parse(row.leaseUntil) : Number.NaN;
      return !Number.isFinite(lease) || lease <= now;
    }
    return false;
  });
  if (claimable) return { action: "claim" };
  if (rows.some((row) => row.status === "running")) return { action: "wait" };
  const allFailed = rows.every((row) => row.status === "failed");
  return { action: "merge", unread, allFailed };
}

function rowOf(row: Record<string, unknown>): PartRow {
  return {
    id: String(row.id ?? ""),
    partIndex: Number(row.part_index ?? 0),
    unit: (String(row.unit ?? "page") === "part" ? "part" : "page") as RangeUnit,
    fromUnit: Number(row.from_unit ?? 1),
    toUnit: Number(row.to_unit ?? 1),
    status: String(row.status ?? "pending") as PartStatus,
    summary: typeof row.summary === "string" ? row.summary : null,
    attempts: Number(row.attempts ?? 0),
    maxAttempts: Number(row.max_attempts ?? PART_MAX_ATTEMPTS),
    leaseUntil: typeof row.lease_until === "string" ? row.lease_until : null,
    errorCode: typeof row.error_code === "string" ? row.error_code : null,
  };
}

/** The rows for one document, in reading order. */
export async function readPartTable(
  client: any,
  input: { documentId: string; userId: string },
): Promise<PartRow[]> {
  if (!input.documentId || !input.userId) return [];
  try {
    const { data, error } = await client
      .from("document_summary_parts")
      .select("id,part_index,unit,from_unit,to_unit,status,summary,attempts,max_attempts,lease_until,error_code")
      .eq("document_id", input.documentId)
      .eq("user_id", input.userId)
      .order("part_index", { ascending: true });
    if (error || !Array.isArray(data)) return [];
    return (data as Array<Record<string, unknown>>).map(rowOf);
  } catch {
    return [];
  }
}

/**
 * Claims up to `limit` parts, and records the split on the way in.
 *
 * The unit count is what seeds the table, and it is passed here so the split and the first claim are
 * one transaction: there is no moment where a job has opened the book and nothing knows how it is
 * divided. A caller that only wants parts passes no count.
 */
export async function claimParts(
  client: any,
  input: {
    documentId: string;
    userId: string;
    workerId: string;
    limit?: number;
    leaseSeconds?: number;
    jobId?: string | null;
    totalUnits?: number | null;
    unit?: RangeUnit;
  },
): Promise<PartRow[]> {
  try {
    const { data, error } = await client.rpc("claim_document_summary_parts", {
      p_document_id: input.documentId,
      p_user_id: input.userId,
      p_worker_id: input.workerId,
      p_limit: Math.max(1, Math.min(input.limit ?? 1, 10)),
      p_lease_seconds: Math.max(30, Math.min(input.leaseSeconds ?? PART_LEASE_SECONDS, 900)),
      p_job_id: input.jobId ?? null,
      p_total_units: input.totalUnits ?? null,
      p_unit: input.unit ?? "page",
    });
    if (error || !Array.isArray(data)) return [];
    return (data as Array<Record<string, unknown>>).map((row) => ({
      ...rowOf(row),
      status: String(row.status ?? "running") as PartStatus,
    }));
  } catch {
    return [];
  }
}

/** Ends one part. False means the caller no longer holds it, and its answer was not written. */
export async function finishPart(
  client: any,
  input: {
    partId: string;
    workerId: string;
    status: "done" | "failed";
    summary?: string | null;
    errorCode?: string | null;
  },
): Promise<boolean> {
  try {
    const { data, error } = await client.rpc("finish_document_summary_part", {
      p_part_id: input.partId,
      p_worker_id: input.workerId,
      p_status: input.status,
      p_summary: input.summary ?? null,
      p_error_code: input.errorCode ?? null,
    });
    return !error && data === true;
  } catch {
    return false;
  }
}

/** Puts the job back in the queue without spending an attempt: the work paused, it did not fail. */
export async function releaseJob(
  client: any,
  input: { jobId: string; workerId: string; availableInSeconds?: number },
): Promise<boolean> {
  try {
    const { data, error } = await client.rpc("release_agent_task_job", {
      p_job_id: input.jobId,
      p_worker_id: input.workerId,
      p_available_in_seconds: Math.max(1, Math.min(input.availableInSeconds ?? 5, 300)),
    });
    return !error && data === true;
  } catch {
    return false;
  }
}

/**
 * The summaries joined into one, in tiers.
 *
 * A hundred part-summaries do not fit one call, so they merge ten at a time and the intermediates
 * merge again: from his side still one message. When a round cannot be made to collapse, the ordered
 * join is the fallback - a summary of the parts in the book's order is honest, and silence is not.
 */
export async function mergePartSummaries(
  complete: Complete,
  parts: { fromUnit: number; toUnit: number; summary: string | null; unit?: RangeUnit }[],
  options: { maxTokens?: number } = {},
): Promise<string> {
  const ordered = parts
    .map((part) => ({ ...part, text: String(part.summary ?? "").trim() }))
    .filter((part) => part.text.length > 0);
  if (ordered.length === 0) return "";
  if (ordered.length === 1) return ordered[0].text;

  let level = ordered.map((part) => `${rangeLabel(part.fromUnit, part.toUnit, part.unit ?? "page")}:\n${part.text}`);
  for (let round = 0; round < MERGE_MAX_ROUNDS && level.length > 1; round += 1) {
    const next: string[] = [];
    for (let index = 0; index < level.length; index += MERGE_TIER_SIZE) {
      const group = level.slice(index, index + MERGE_TIER_SIZE);
      if (group.length === 1) {
        next.push(group[0]);
        continue;
      }
      try {
        const answer = await complete(
          [
            { role: "system", content: MERGE_SYSTEM },
            { role: "user", content: group.join("\n\n") },
          ],
          { maxTokens: options.maxTokens ?? MERGE_MAX_TOKENS },
        );
        // A tier answer that repeats the instruction it was given is not a summary of the book.
        const cleaned = stripCopiedInstruction(answer.trim(), [MERGE_SYSTEM]);
        if (cleaned.copied.length > 0) {
          console.warn(JSON.stringify({ fn: "document_summary", event: "instruction_copied", where: "merge", lines: cleaned.copied.length }));
        }
        next.push(cleaned.text || group.join("\n\n"));
      } catch {
        // A tier that did not answer keeps its parts, in order: the book is never lost to one call.
        next.push(group.join("\n\n"));
      }
    }
    level = next;
  }
  return level.join("\n\n");
}

/**
 * The merged summary already stored for this document, when it covers the whole book.
 *
 * The document is read once and the turn is answered as often as it is asked: a second question about
 * the same book reuses this instead of merging again. A summary of a book with an unread range is
 * never stored, so this can never hand back a partial read as the whole.
 */
export async function readStoredSummary(
  client: any,
  input: { documentId: string; userId: string; partsTotal: number },
): Promise<string | null> {
  if (!input.documentId || !input.userId) return null;
  try {
    const { data, error } = await client
      .from("document_summaries")
      .select("summary,parts_total,parts_done,unread")
      .eq("document_id", input.documentId)
      .eq("user_id", input.userId)
      .maybeSingle();
    if (error || !data) return null;
    const row = data as Record<string, unknown>;
    const summary = typeof row.summary === "string" ? row.summary.trim() : "";
    if (!summary) return null;
    const unread = Array.isArray(row.unread) ? row.unread : [];
    const total = Number(row.parts_total ?? 0);
    const done = Number(row.parts_done ?? 0);
    if (unread.length > 0) return null;
    if (total > 0 && done > 0 && done < total) return null;
    if (input.partsTotal > 0 && total > 0 && total !== input.partsTotal) return null;
    return summary;
  } catch {
    return null;
  }
}

/** Stores a complete merged summary against its document. Best effort: the message is the delivery. */
export async function storeSummary(
  client: any,
  input: {
    documentId: string;
    userId: string;
    summary: string;
    partsTotal: number;
    partsDone: number;
    unread: UnitRange[];
  },
): Promise<boolean> {
  const summary = String(input.summary ?? "").trim();
  if (!input.documentId || !input.userId || !summary) return false;
  if ((input.unread ?? []).length > 0) return false;
  try {
    const { error } = await client
      .from("document_summaries")
      .upsert({
        document_id: input.documentId,
        user_id: input.userId,
        summary,
        parts_total: input.partsTotal,
        parts_done: input.partsDone,
        unread: input.unread ?? [],
        updated_at: new Date().toISOString(),
      }, { onConflict: "document_id" });
    return !error;
  } catch {
    return false;
  }
}

export interface PartRunDeps {
  /** Service-role client: the table is closed to clients. */
  client: any;
  /** This run's identity, and the only name that may end the parts it claimed. */
  workerId: string;
  complete: Complete;
  /** Where the ranges are read from. No source means nothing can be read, and that is said. */
  source: UnitSource | null;
  /** The single message, written once by the caller's claim on the job. */
  deliver: (text: string) => Promise<{ delivered: boolean; messageId?: string | null; reason?: string }>;
  /**
   * Ends the job. `completed` cannot be expressed without a delivery: the status carries the proof
   * in its own type, so a run that wrote an answer and failed to push it cannot claim success even
   * if someone later adds a branch that tries. On 15 Dec two rows said completed with delivered
   * false, and a stored row on an account with no Telegram chat read as a message that arrived.
   */
  finishJob: (
    input:
      | { status: "completed"; result: { delivered: true } & Record<string, unknown>; errorCode?: string; errorMessage?: string }
      | { status: "failed" | "partial" | "duplicate"; result?: Record<string, unknown>; errorCode?: string; errorMessage?: string },
  ) => Promise<boolean>;
  /** Extends the job's lease while parts are being read. */
  heartbeat?: () => Promise<void>;
  /** A merged summary already stored for this document and covering the whole book, if there is one. */
  storedSummary?: () => Promise<string | null>;
  /** Stores the merged summary against the document, once it covers the whole book. */
  saveSummary?: (summary: string, info: { partsTotal: number; partsDone: number }) => Promise<void>;
  /** How long this run may take before it hands the rest back. */
  budgetMs?: number;
  concurrency?: number;
  leaseSeconds?: number;
  /** Waiting, injected so a test does not have to wait for the backoff it is proving. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  log?: (event: Record<string, unknown>) => void;
}

export interface PartRunInput {
  userId: string;
  documentId: string;
  jobId: string;
  conversationId: string | null;
  /** How many times this book has already been handed back. Read from the job, written back to it. */
  pauses?: number;
}

export interface PartRunResult {
  status: "completed" | "failed" | "partial" | "paused" | "duplicate";
  delivered: boolean;
  partsDone: number;
  partsTotal: number;
  unread: UnitRange[];
  messageId?: string | null;
  reason?: string;
}

function countDone(rows: PartRow[]): number {
  return rows.filter((row) => row.status === "done").length;
}

/**
 * Runs the summary of one book and answers it.
 *
 * Never throws: every way out of here either delivers the merged summary, says the file could not be
 * opened, or hands the book back for the next run with what it already read written down.
 */
/**
 * Ends the job with the settlement the delivery earned.
 *
 * `completed` means the answer reached him; `duplicate` means another job answered this turn and
 * this one delivered nothing; `partial` means the answer was written and did not reach him.
 */
async function settleDelivery(
  deps: PartRunDeps,
  spoken: { delivered: boolean; reason?: string | null },
  outcome: Record<string, unknown>,
): Promise<"completed" | "partial" | "duplicate"> {
  if (spoken.reason === "duplicate") {
    await deps.finishJob({ status: "duplicate", result: { ...outcome, delivered: false } });
    return "duplicate";
  }
  if (spoken.delivered) {
    await deps.finishJob({ status: "completed", result: { ...outcome, delivered: true } });
    return "completed";
  }
  await deps.finishJob({ status: "partial", result: { ...outcome, delivered: false } });
  return "partial";
}

export async function runDocumentSummaryParts(
  deps: PartRunDeps,
  input: PartRunInput,
): Promise<PartRunResult> {
  const log = deps.log ?? ((event: Record<string, unknown>) => console.log(JSON.stringify({ fn: "document_summary_parts", ...event })));
  const now = deps.now ?? (() => Date.now());
  const budget = deps.budgetMs ?? 150_000;
  const ceiling = Math.max(1, Math.min(deps.concurrency ?? PART_CONCURRENCY, 10));
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  // The provider's own back-pressure, in one place: the run starts at the ceiling and steps down when
  // the provider says it is at capacity, instead of hammering it with ten calls again.
  let live = ceiling;
  let pushedBack = false;
  const throttle: Throttle = {
    concurrency: () => Math.max(1, live),
    slowDown: () => {
      live = Math.max(1, Math.floor(live / 2));
      pushedBack = true;
    },
    throttled: () => pushedBack,
  };
  const startedAt = now();

  const fail = async (reason: string, errorCode: string): Promise<PartRunResult> => {
    const spoken = await deps.deliver(NO_DOCUMENT_SENTENCE).catch(() => ({ delivered: false }));
    await deps.finishJob({ status: "failed", errorCode, errorMessage: reason }).catch(() => false);
    log({ event: "summary_failed", job_id: input.jobId, reason });
    return { status: "failed", delivered: spoken.delivered, partsDone: 0, partsTotal: 0, unread: [], reason };
  };

  if (!input.documentId || !input.conversationId) return await fail("invalid_payload", "invalid_summary_payload");
  const source = deps.source;
  const totalUnits = Math.floor(Number(source?.totalUnits ?? 0) || 0);
  if (!source || totalUnits < 1) return await fail("document_not_found", "document_not_found");
  const unit = source.unit;

  // Out of time before the first claim: nothing has been read and nothing is said. The book is
  // handed back rather than reported as missing, because it is not missing, it is unfinished.
  if (now() - startedAt >= budget) {
    return { status: "paused", delivered: false, partsDone: 0, partsTotal: 0, unread: [], reason: "no_time" };
  }

  // The parts are read in batches of `concurrency`, each claimed on its own, so one worker holds ten
  // parts and ten workers hold ten different ones.
  for (;;) {
    if (now() - startedAt >= budget) break;
    const claimed = await claimParts(deps.client, {
      documentId: input.documentId,
      userId: input.userId,
      workerId: deps.workerId,
      limit: throttle.concurrency(),
      leaseSeconds: deps.leaseSeconds ?? PART_LEASE_SECONDS,
      jobId: input.jobId,
      // The split is recorded inside this claim: the count is only needed while the table is empty,
      // and seeding again inserts nothing.
      totalUnits,
      unit,
    });
    if (!claimed.length) break;
    await deps.heartbeat?.().catch(() => false);
    await Promise.all(claimed.map((part) => readOnePart(deps, part, log, throttle, sleep)));
    // A batch that met a provider at capacity pauses before asking for more work.
    if (throttle.throttled()) await sleep(CAPACITY_BACKOFF_MS[0]);
    const table = await readPartTable(deps.client, { documentId: input.documentId, userId: input.userId });
    if (decideNext(table, now()).action === "merge") break;
  }

  const table = await readPartTable(deps.client, { documentId: input.documentId, userId: input.userId });
  const decision = decideNext(table, now());
  const partsTotal = table.length;
  const partsDone = countDone(table);
  const merged = () =>
    mergePartSummaries(
      deps.complete,
      table.map((row) => ({ fromUnit: row.fromUnit, toUnit: row.toUnit, summary: row.summary, unit: row.unit })),
    );

  if (decision.action === "empty") return await fail("no_parts", "document_not_found");
  if (decision.action === "merge" && decision.allFailed) return await fail("all_parts_failed", "all_parts_failed");

  if (decision.action === "merge") {
    // The book is read once and the turn is answered as often as it is asked: a complete summary
    // already stored for this document is reused instead of merging the parts again.
    const whole = decision.unread.length === 0;
    const stored = whole && deps.storedSummary ? await deps.storedSummary().catch(() => null) : null;
    const summary = stored ?? await merged();
    if (whole && !stored && summary.trim() && deps.saveSummary) {
      await deps.saveSummary(summary.trim(), { partsTotal, partsDone }).catch(() => undefined);
    }
    const coverage = partsCoverageLine({ totalUnits, unit, unread: decision.unread });
    const text = [summary.trim(), coverage].filter(Boolean).join("\n\n");
    if (!text.trim()) return await fail("empty_summary", "empty_summary");
    const spoken = await deps.deliver(text);
    log({
      event: "book_answered",
      job_id: input.jobId,
      unit,
      parts_total: partsTotal,
      parts_done: partsDone,
      unread: decision.unread.length,
      delivered: spoken.delivered,
    });
    // What happened decides the row. `completed` means the book was read to the end AND the answer
    // reached him; a summary that was written and not pushed is `partial` with the reason, because
    // a row that says completed while delivered is false is a lie the whole ledger then repeats.
    const outcome = {
      unit,
      parts_total: partsTotal,
      parts_done: partsDone,
      unread: decision.unread,
      message_id: spoken.messageId ?? null,
      delivery_reason: spoken.reason ?? null,
    };
    const terminal = await settleDelivery(deps, spoken, outcome);
    return {
      status: terminal,
      delivered: spoken.delivered,
      partsDone,
      partsTotal,
      unread: decision.unread,
      messageId: spoken.messageId ?? null,
      reason: spoken.reason,
    };
  }

  // Parts remain. Hand the book back rather than spend the job's attempts on work that is simply not
  // finished: the next claim continues from the table, and a part another worker is reading is left
  // to that worker.
  const pauses = Number(input.pauses ?? 0) + 1;
  if (pauses > MAX_PAUSES) {
    // Handed back too many times to keep waiting, so it is spoken as it stands, with the ranges that
    // were never read named in the coverage line.
    const summary = await merged();
    const remaining = table
      .filter((row) => row.status !== "done")
      .map((row) => ({ from: row.fromUnit, to: row.toUnit }));
    const lastUnit = table.reduce((max, row) => Math.max(max, row.toUnit), 0);
    if (lastUnit > 0 && lastUnit < totalUnits) remaining.push({ from: lastUnit + 1, to: totalUnits });
    const coverage = partsCoverageLine({ totalUnits, unit, unread: remaining });
    const text = [summary.trim(), coverage].filter(Boolean).join("\n\n");
    const spoken = text.trim() ? await deps.deliver(text) : await deps.deliver(NO_DOCUMENT_SENTENCE);
    log({ event: "book_paused_out", job_id: input.jobId, parts_done: partsDone, parts_total: partsTotal });
    const pausedOut = { unit, parts_total: partsTotal, parts_done: partsDone, paused_out: true };
    const pausedTerminal = await settleDelivery(deps, spoken, pausedOut);
    return {
      status: pausedTerminal,
      delivered: spoken.delivered,
      partsDone,
      partsTotal,
      unread: remaining,
      messageId: spoken.messageId ?? null,
      reason: "paused_out",
    };
  }

  log({ event: "book_paused", job_id: input.jobId, parts_done: partsDone, parts_total: partsTotal, pauses });
  return { status: "paused", delivered: false, partsDone, partsTotal, unread: [], reason: decision.action };
}

/** One part: the range, one call, the finish. A part that breaks is a part, never the book. */
async function readOnePart(
  deps: PartRunDeps,
  part: PartRow,
  log: (event: Record<string, unknown>) => void,
  throttle: Throttle,
  sleep: (ms: number) => Promise<void>,
): Promise<void> {
  let batch: { text: string } | null = null;
  try {
    batch = await deps.source!.read(part.fromUnit, part.toUnit);
  } catch (error) {
    batch = null;
    log({ event: "range_unreadable", part: part.partIndex, from: part.fromUnit, to: part.toUnit, reason: (error as Error)?.message ?? "error" });
  }
  if (!batch || !batch.text.trim()) {
    await finishPart(deps.client, {
      partId: part.id,
      workerId: deps.workerId,
      status: "failed",
      errorCode: "range_unreadable",
    });
    log({ event: "part_unreadable", part: part.partIndex, from: part.fromUnit, to: part.toUnit });
    return;
  }

  // The provider at capacity is not the part failing: it is the provider asking for time. The same
  // part is asked again after a pause, and the run stops asking ten times at once. Only a part that
  // is still unanswered after that is written off, and only then is its range named unread.
  for (let attempt = 0; ; attempt += 1) {
    let answer = "";
    try {
      answer = await deps.complete(partMessages(part, batch.text), { maxTokens: PART_MAX_TOKENS });
    } catch (error) {
      const kind = classifyProviderFailure(error);
      const reason = String((error as Error)?.message ?? error ?? "error").slice(0, 200);
      if (kind === "capacity" && attempt < CAPACITY_RETRIES) {
        throttle.slowDown();
        const wait = CAPACITY_BACKOFF_MS[Math.min(attempt, CAPACITY_BACKOFF_MS.length - 1)];
        log({ event: "part_backing_off", part: part.partIndex, attempt: attempt + 1, wait_ms: wait, reason, concurrency: throttle.concurrency() });
        await sleep(wait);
        continue;
      }
      await finishPart(deps.client, {
        partId: part.id,
        workerId: deps.workerId,
        status: "failed",
        errorCode: kind === "capacity" ? "provider_capacity" : "part_summary_failed",
      });
      log({ event: "part_failed", part: part.partIndex, attempt: attempt + 1, kind, reason });
      return;
    }
    // The measured leak: the reply ended with the rule itself («متقوليش إنك مش قادرة ... واعرضي ...»).
    // A line of it that appears verbatim in the prompt is the prompt, not the book.
    const cleaned = stripCopiedInstruction(answer.trim(), [PART_SYSTEM]);
    if (cleaned.copied.length > 0) {
      console.warn(JSON.stringify({ fn: "document_summary", event: "instruction_copied", where: "part", lines: cleaned.copied.length }));
    }
    const summary = cleaned.text.slice(0, PART_SUMMARY_CHARS);
    await finishPart(deps.client, {
      partId: part.id,
      workerId: deps.workerId,
      status: "done",
      summary,
    });
    return;
  }
}
