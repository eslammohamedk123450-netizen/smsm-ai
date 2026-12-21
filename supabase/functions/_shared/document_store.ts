// A file she keeps, instead of a file she reads once.
//
// The intake used to cut a document at 6,000 characters, paste that into the turn, and forget the
// rest: the end of a document never reached her, and a question about question five was answered from
// page one. This module is the store behind that: a document is split into its parts on arrival, the
// parts are written down, and a later question reaches the part that answers it.
//
// Two rules shape the interface.
//   * The file travels as an envelope, never as prompt text. The channel wraps the document in
//     `<<solina-file name="…">> … <</solina-file>>`, the router takes it out of the message before the
//     model is called, and what the model sees is a one-line reference plus, when the turn asks
//     something, the one part that answers. A greeting after a file costs nothing.
//   * The store is the account's. Every read is scoped by user_id, so a document id from another
//     account returns nothing rather than somebody else's file.

import {
  DOCUMENT_PART_NOT_FOUND,
  searchDocumentParts,
  splitDocumentParts,
  type DocumentPart,
  type DocumentPartAnswer,
} from "./document_parts.ts";

/**
 * The most one document may be split into.
 *
 * A safety net, not a restriction: it exists so one file cannot fill the database, and it is sized
 * so that no real book ever touches it. A thousand-page Arabic book is about 1,800,000 characters,
 * which is 1,500 parts at the size below; this sits above that with room to spare. A file that does
 * exceed it is never silently cut - the store says it was cut, and the opening line tells him the
 * file is bigger than she can read whole.
 */
export const MAX_DOCUMENT_PARTS = 2000;
/** The most text one part carries. It is what a turn pays for when the part is carried. */
export const DOCUMENT_PART_CHARS = 1200;

const OPEN = /<<solina-file(?:\s+name="([^"]*)")?\s*>>/u;
const CLOSE = "<</solina-file>>";
const DOCUMENT_ID = /solina-doc:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/giu;

/** The envelope the channel wraps a document in. */
export function documentEnvelope(name: string, text: string, totalChars?: number | null): string {
  const safeName = String(name ?? "ملف").replace(/"/gu, " ");
  const carried = String(text ?? "").trim();
  const total = typeof totalChars === "number" && Number.isFinite(totalChars) ? Math.trunc(totalChars) : carried.length;
  const cut = total > carried.length;
  // Measured on 16 Dec: a 67 KB file reached the model as its first 12,000 characters with nothing
  // saying so, and she described the opening and summarised from it. A cap the model does not know
  // about is worse than no file support: it produces confident answers about a fifth of a document.
  const head = cut
    ? `<<solina-file name="${safeName}" shown="${carried.length}" of="${total}">>`
    : `<<solina-file name="${safeName}">>`;
  const note = cut
    ? `\n[الملف أطول من اللي وصل: ده أول ${carried.length} حرف من ${total}. متقولش إنك قريت الملف كله، وقول إن الرد على الجزء اللي اتقرا.]`
    : "";
  return `${head}\n${carried}${note}\n${CLOSE}`;
}

/**
 * A PostgREST client for the two tables a kept document lives in, for callers that are not the router.
 *
 * The channel has the service key and no supabase client; the router has both. This is the smallest
 * thing that lets the channel keep a file for a later job with the same `storeDocument` the router
 * uses, so there is one writer and one shape, not two.
 */
export function documentRest(
  base: string,
  serviceKey: string,
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>,
): any {
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json",
  };
  const table = (name: string) => {
    let method = "GET";
    let body: unknown = null;
    let query = "";
    let single = false;
    const send = async () => {
      const response = await fetchImpl(`${base.replace(/\/+$/, "")}/rest/v1/${name}${query}`, {
        method,
        headers: {
          ...headers,
          ...(method === "POST" ? { Prefer: "return=representation" } : {}),
        },
        ...(body === null ? {} : { body: JSON.stringify(body) }),
      });
      if (!response.ok) {
        const reason = await response.text().catch(() => "");
        return { data: null, error: { message: `${response.status} ${reason}`.trim() } };
      }
      const text = await response.text().catch(() => "");
      const parsed = text ? JSON.parse(text) : null;
      if (Array.isArray(parsed)) return { data: single ? parsed[0] ?? null : parsed, error: null };
      return { data: parsed, error: null };
    };
    const chain = {
      insert(rows: unknown) {
        method = "POST";
        body = rows;
        return chain;
      },
      delete() {
        method = "DELETE";
        return chain;
      },
      select() {
        query = `${query}${query ? "&" : "?"}select=*`;
        return chain;
      },
      eq(column: string, value: string) {
        query = `${query}${query ? "&" : "?"}${column}=eq.${encodeURIComponent(value)}`;
        return chain;
      },
      order(column: string, options: { ascending?: boolean } = {}) {
        query = `${query}${query ? "&" : "?"}order=${encodeURIComponent(column)}.${options.ascending === false ? "desc" : "asc"}`;
        return chain;
      },
      limit(count: number) {
        query = `${query}${query ? "&" : "?"}limit=${Math.max(0, Math.trunc(count))}`;
        return chain;
      },
      single() {
        single = true;
        return send();
      },
      /**
       * The supabase shape `readDocumentParts` already uses for its ownership check. Without it the
       * reader throws on this client, which is how a document read became a failed step instead of
       * a document.
       */
      maybeSingle() {
        single = true;
        return send();
      },
      then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
        return send().then(resolve, reject);
      },
    };
    return chain;
  };
  return {
    from: table,
    /**
     * The RPC half of the client. `rememberAccountMemory` writes through `suly_memory_write`, so a
     * client with only `from` turns every memory save into a silent no-op - measured on 15 Dec: the
     * loop's memory.save answered `not_saved` with nothing in the log, because `supabase.rpc` did not
     * exist on this object and the writer's catch swallowed it.
     */
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      try {
        const response = await fetchImpl(`${base.replace(/\/+$/, "")}/rest/v1/rpc/${name}`, {
          method: "POST",
          headers,
          body: JSON.stringify(args),
        });
        if (!response.ok) {
          const reason = await response.text().catch(() => "");
          return { data: null, error: { message: `${response.status} ${reason}`.trim() } };
        }
        const text = await response.text().catch(() => "");
        return { data: text ? JSON.parse(text) : null, error: null };
      } catch (error) {
        return { data: null, error: { message: String((error as Error)?.message ?? error) } };
      }
    },
  };
}

/**
 * The facts about a file that carried no text: its name, that nothing was read from it, and why.
 *
 * It is data handed to the model, not a reply. She reads the name and the verdict and says it in her
 * own words, which is the difference between a person answering and a string answering.
 */
export function documentFactLine(name: string, reason?: string | null): string {
  const why = reason === "no_text_layer"
    ? "الملف صور من غير طبقة نص"
    : reason === "unreadable"
    ? "الملف ما اتفتحش"
    : reason === "empty"
    ? "الملف فاضي"
    : "مفيش كلام اتقرأ منه";
  return `[ملف: ${String(name ?? "ملف").trim() || "ملف"} — اتقرأ 0 حرف، ${why}]`;
}

/**
 * What the model is given about a file on the turn it arrives: notes, not a receipt.
 *
 * Not the file, and not a report for him to read either. She gets the name, the page count, what the
 * read covered, and three samples from the start, the middle and the end - the mechanics she needs to
 * know what the book is about. What she says is her own: the name, the page count, one line about the
 * subject, and a question with an offer. The notes are the inside of the turn, never the outside.
 */
export function documentOpeningLine(input: {
  name: string;
  chars: number;
  /** How many characters the file really has, when the turn carries only the front of it. */
  totalChars?: number | null;
  text: string;
  pages?: number | null;
  /** How many pages were actually read, when the read stopped before the last page. */
  pagesRead?: number | null;
  /** One sample per position, read on their own, each with the page it came from. */
  samples?: ReadonlyArray<{ page: number; text: string }>;
  documentId?: string | null;
  /** The Telegram file id, so the job that follows can read the whole file rather than the turn's part. */
  fileId?: string | null;
  /** True when only the front of the file was kept, so the facts say so instead of pretending. */
  truncated?: boolean;
  /**
   * True when his message already says what to do with the file.
   *
   * Then the notes are silent about it: a model handed the name, the page count and the subject
   * repeats them back whether or not it was told to, and the reply on that branch is the
   * acknowledgement and nothing else. The facts are used while summarising, not while announcing.
   */
  silent?: boolean;
}): string {
  const name = String(input.name ?? "ملف").trim() || "ملف";
  const pages = Number(input.pages ?? 0);
  const read = Number(input.pagesRead ?? 0);
  const handle = input.documentId ? ` — solina-doc:${input.documentId}` : "";
  const file = input.fileId && input.documentId ? ` — tg-file:${input.fileId}` : "";
  const cut = input.truncated ? " — الملف أطول من اللي أقدر أقراه كله، فالمتاح منه الجزء الأول بس" : "";

  if (input.silent) {
    // He said what he wants, so there is nothing to tell him about the file: no name, no page count,
    // no subject line. What she needs is that it arrived and was read.
    return "[الملف وصل واتقرأ. متذكرش اسمه ولا عدد صفحاته ولا موضوعه في الرد؛ هو طلب حاجة، فالرد هو التأكيد بس.]";
  }

  const notes: string[] = ["[ملاحظات داخلية عن الملف اللي وصل — مش للعرض]"];
  notes.push(`الاسم: ${name}${handle}${file}${cut}`);
  if (pages > 0) {
    notes.push(`عدد الصفحات: ${pages}${read > 0 && read < pages ? ` (اتقرأ ${read} منها)` : ""}`);
  } else {
    // "First N of M", never just N: a cap the model cannot see produced confident answers about a
    // fifth of a 67 KB file on 16 Dec.
    const total = typeof input.totalChars === "number" && Number.isFinite(input.totalChars) ? Math.trunc(input.totalChars) : input.chars;
    if (total > input.chars) {
      notes.push(`الحجم: ${total} حرف، ووصل منها ${input.chars} حرف بس. متقولش إنك قريت الملف كله، وقول إن الرد على الجزء اللي اتقرا.`);
    } else {
      notes.push(`الحجم: ${input.chars} حرف`);
    }
  }

  const given = (input.samples ?? []).filter((sample) => String(sample.text ?? "").trim().length > 0);
  if (given.length > 0) {
    given.forEach((sample, index) => {
      const where = index === 0 ? "من الأول" : index === given.length - 1 ? "من الآخر" : "من النص";
      notes.push(`${where} (صفحة ${sample.page}): ${String(sample.text).trim().slice(0, SAMPLE_CHARS)}`);
    });
  } else {
    const samples = sampleLines(input.text);
    if (samples.length > 0) {
      notes.push(`من الأول: ${samples[0]}`);
      notes.push(`من النص: ${samples[1] ?? samples[0]}`);
      notes.push(`من الآخر: ${samples[2] ?? samples[0]}`);
    }
  }
  notes.push("[آخر الملاحظات]");
  notes.push("متعرضيش الملاحظات دي ولا سطورها ولا أرقامها.");
  return notes.join("\n");
}

/** The most one sample may say. A sample is a sense of the book, not a page of it. */
export const SAMPLE_CHARS = 90;

/**
 * Three lines from across the file: near the start, near the middle, near the end.
 *
 * Short lines are skipped - a page number or a heading says nothing about the content - and the same
 * line is never shown twice, so a one-page file gives one sample rather than three copies of it.
 */
export function sampleLines(text: string): string[] {
  const all = String(text ?? "")
    .split(/\r?\n/u)
    .map((line) => line.replace(/\[صفحة \d+\]/gu, "").trim())
    .filter((line) => line.length > 0);
  // A page number or a heading says nothing about the content, so very short lines are skipped - but
  // a file of short lines still gets its samples rather than none.
  const long = all.filter((line) => line.length >= 8);
  const lines = long.length > 0 ? long : all;
  if (lines.length === 0) return [];
  const at = (fraction: number) => lines[Math.min(lines.length - 1, Math.max(0, Math.round((lines.length - 1) * fraction)))];
  const picked: string[] = [];
  for (const candidate of [at(0.05), at(0.5), at(0.92)]) {
    const short = candidate.length <= SAMPLE_CHARS ? candidate : `${candidate.slice(0, SAMPLE_CHARS)}…`;
    if (!picked.includes(short)) picked.push(short);
  }
  return picked;
}

export interface ReadEnvelope {
  name: string;
  text: string;
  /** The message with the envelope taken out: what the person actually said. */
  stripped: string;
}

/**
 * Take the envelope out of a message.
 *
 * Null when the message carries none, which is every message that is not a document. A message with an
 * envelope and a question in it keeps the question: he sends a file and asks about it in one line, and
 * that line is the turn.
 */
export function readDocumentEnvelope(message: string): ReadEnvelope | null {
  const source = String(message ?? "");
  const open = OPEN.exec(source);
  if (!open) return null;
  const start = open.index + open[0].length;
  const closeAt = source.indexOf(CLOSE, start);
  if (closeAt < 0) return null;
  const text = source.slice(start, closeAt).trim();
  const stripped = `${source.slice(0, open.index)} ${source.slice(closeAt + CLOSE.length)}`.replace(/\s+/gu, " ").trim();
  return { name: (open[1] ?? "ملف").trim() || "ملف", text, stripped };
}

/**
 * What the model is told about a stored file: that it exists, where it is, and what is in it.
 *
 * The index is the part labels, capped, so a question can name one («سؤال خمسة»), and so she can say
 * what the file contains without reading it. It is a reference, not the file.
 */
export function documentRefLine(
  id: string,
  name: string,
  labels: ReadonlyArray<string>,
  partCount = labels.length,
): string {
  const shown = labels.slice(0, 20);
  const more = partCount > shown.length ? `، و${partCount - shown.length} جزء كمان` : "";
  return `[ملف «${name}» اتخزن — solina-doc:${id}]\nالملف فيه ${partCount} جزء: ${shown.join("، ")}${more}. لو السؤال عن حاجة فيه، الجزء اللي بيجاوبها بيتجاب لوحده.`;
}

/**
 * The one line that tells the turn a file already exists on this account.
 *
 * The owner's decision, 17 Dec: a turn that asks «لخص الملف» on an account that holds the file was
 * answered «مفيش تطبيق ملفات» - the model did not know the file was there, because nothing in the
 * prompt said so unless the file arrived with the turn. So the prompt carries a reference: the name
 * and the date, never the content, and only for the newest file (two at most). The text itself is
 * still fetched only when the turn asks for it.
 */
/** A stored file as the reference line sees it: its name, its date, and - deliberately - its text. */
export type ReferenceDocument = {
  /** The row's id, so a turn can name the file it means. Never printed by the reference line. */
  id?: string;
  name: string;
  createdAt: string | null;
  /** Carried so the rule can be tested at this function: the line never emits any of it. */
  text?: string | null;
};

export function documentRefSentences(
  documents: ReadonlyArray<ReferenceDocument>,
  options: { limit?: number; timeZone?: string } = {},
): string | null {
  const limit = Math.max(1, Math.min(2, Math.trunc(options.limit ?? 1)));
  // Only the name and the date are read; `document.text` is never touched below.
  const shown = documents.filter((document) => String(document.name ?? "").trim().length > 0).slice(0, limit);
  if (shown.length === 0) return null;
  const day = (iso: string | null): string => {
    if (!iso) return "";
    const at = new Date(iso);
    if (Number.isNaN(at.getTime())) return "";
    try {
      return new Intl.DateTimeFormat("ar-EG", { day: "numeric", month: "long", year: "numeric", timeZone: options.timeZone ?? "Africa/Cairo" }).format(at);
    } catch {
      return at.toISOString().slice(0, 10);
    }
  };
  const lines = shown.map((document) => {
    const date = day(document.createdAt);
    // «اتخزن في» and not «بتاريخ»: next to a name that says فاتورة, a bare date reads as the
    // invoice's own date. This is the date the file was kept, and the line has to say which fact it is.
    return date
      ? `عندك ملف «${document.name}» اتخزن في ${date}.`
      : `عندك ملف «${document.name}» متخزن.`;
  });
  return lines.join("\n");
}

/** The newest stored documents on this account, name and date only. */
export async function recentStoredDocuments(
  client: any,
  input: { userId: string; limit?: number },
): Promise<Array<{ id: string; name: string; createdAt: string | null }>> {
  if (!input.userId) return [];
  try {
    const { data, error } = await client
      .from("reference_documents")
      .select("id,name,created_at")
      .eq("user_id", input.userId)
      .order("created_at", { ascending: false })
      .limit(Math.max(1, Math.min(5, Math.trunc(input.limit ?? 2))));
    if (error || !Array.isArray(data)) return [];
    return data
      .filter((row: { id?: unknown }) => typeof row.id === "string")
      .map((row: { id: string; name?: unknown; created_at?: unknown }) => ({
        id: row.id,
        name: String(row.name ?? "ملف"),
        createdAt: typeof row.created_at === "string" ? row.created_at : null,
      }));
  } catch {
    return [];
  }
}

/** The most recent stored document a conversation mentions, or null. */
export function recentDocumentId(text: string): string | null {
  const ids = [...String(text ?? "").matchAll(DOCUMENT_ID)].map((match) => match[1]);
  return ids.length > 0 ? ids[ids.length - 1] : null;
}

export interface StoreDocumentInput {
  userId: string;
  name: string;
  text: string;
  mime?: string | null;
  source?: string | null;
  messageId?: string | null;
  /** The conversation the file arrived in, so a later turn that accepts the offer can find it. */
  conversationId?: string | null;
  /** The Telegram file id, so the summary job can read the pages the turn could not carry. */
  telegramFileId?: string | null;
}

export interface StoredDocument {
  id: string;
  name: string;
  parts: number;
  chars: number;
  /** True when the file was longer than the cap: what was kept is the front of it, not all of it. */
  truncated?: boolean;
  /** The part labels, so the reference line can index the file without reading it back. */
  labels: string[];
}

/**
 * Split a document and write its parts down.
 *
 * Null when there is nothing to store or the write failed: a turn must not die because a file could
 * not be kept, so the caller falls back to what it had. Nothing here throws on a bad row.
 */
export async function storeDocument(supabase: any, input: StoreDocumentInput): Promise<StoredDocument | null> {
  const text = String(input.text ?? "").trim();
  if (!text || !input.userId) return null;
  const split = splitDocumentParts(text, { maxChars: DOCUMENT_PART_CHARS });
  const parts = split.slice(0, MAX_DOCUMENT_PARTS);
  const truncated = split.length > MAX_DOCUMENT_PARTS;
  if (parts.length === 0) return null;
  // The same file sent again is the same document. A second row would be a fragment of the book
  // living beside the whole of it, and the conversation would pick whichever came last.
  if (input.telegramFileId) {
    try {
      const { data: existing } = await supabase
        .from("reference_documents")
        .select("id,name,chars,parts")
        .eq("user_id", input.userId)
        .eq("telegram_file_id", input.telegramFileId)
        .order("created_at", { ascending: false })
        .limit(1);
      const row = Array.isArray(existing) ? existing[0] : null;
      if (row && typeof row.id === "string" && Number(row.parts ?? 0) > 0) {
        return {
          id: row.id,
          name: String(row.name ?? input.name ?? "ملف"),
          parts: Number(row.parts ?? 0),
          chars: Number(row.chars ?? 0),
          labels: [],
          truncated: false,
        };
      }
    } catch {
      // A failed lookup is a new document, not a lost file.
    }
  }

  const { data, error } = await supabase
    .from("reference_documents")
    .insert({
      user_id: input.userId,
      name: String(input.name ?? "ملف").slice(0, 200),
      mime: input.mime ?? null,
      chars: text.length,
      parts: parts.length,
      source: input.source ?? null,
      message_id: input.messageId ?? null,
      conversation_id: input.conversationId ?? null,
      telegram_file_id: input.telegramFileId ?? null,
    })
    .select("id")
    .single();
  const id = data && typeof data.id === "string" ? data.id : null;
  if (error || !id) {
    console.error("Could not store a reference document:", error?.message ?? "no id returned");
    return null;
  }
  const rows = parts.map((part, position) => ({ document_id: id, position, label: part.label, body: part.text }));
  const { error: partsError } = await supabase.from("reference_document_parts").insert(rows);
  if (partsError) {
    console.error("Could not store a reference document's parts:", partsError.message);
    // The document row without its parts is a reference to nothing: it would answer every question
    // with «مفيش جزء». Removed rather than left behind.
    await supabase.from("reference_documents").delete().eq("id", id);
    return null;
  }
  return {
    id,
    name: input.name,
    parts: parts.length,
    chars: text.length,
    labels: parts.map((part) => part.label),
    truncated,
  };
}

/**
 * The newest document kept in a conversation, or null.
 *
 * This is how a later turn finds the file the offer was about: the conversation is the record, not a
 * marker scraped out of the text and not a word in his message.
 */
export async function newestDocumentForConversation(
  client: any,
  input: { userId: string; conversationId: string },
): Promise<{ id: string; name: string; telegramFileId: string | null } | null> {
  if (!input.userId) return null;
  try {
    // Read by the account, rank the conversation first, and never filter by it.
    //
    // The rule, and the reason it is written here rather than remembered: a conversation is a filter
    // only when the row is guaranteed to carry one, and a preference everywhere else. Measured on 17
    // Dec on his own account: «فاتورة-النور.pdf» was stored with conversation_id NULL (row 9565a088),
    // and a turn on another conversation could not reach it - the .eq below turned a document that
    // exists into a document that is not there. The same shape will come back for pictures and links,
    // which is why the ranking is by the row and not by the kind of thing.
    const { data, error } = await client
      .from("reference_documents")
      .select("id,name,telegram_file_id,conversation_id")
      .eq("user_id", input.userId)
      .order("created_at", { ascending: false })
      .limit(20);
    if (error || !Array.isArray(data) || data.length === 0) return null;
    type Row = { id?: unknown; name?: unknown; telegram_file_id?: unknown; conversation_id?: unknown };
    const rows = (data as Row[]).filter((row) => typeof row.id === "string");
    if (rows.length === 0) return null;
    // This conversation first, then the ones with no conversation at all, then anything else on the
    // account - newest first within each rank, because the query already ordered them that way.
    const rank = (row: Row) =>
      row.conversation_id === input.conversationId ? 0 : row.conversation_id === null || row.conversation_id === undefined ? 1 : 2;
    const best = [...rows].sort((a, b) => rank(a) - rank(b))[0];
    if (typeof best?.id !== "string") return null;
    return {
      id: best.id,
      name: String(best.name ?? "ملف"),
      telegramFileId: typeof best.telegram_file_id === "string" ? best.telegram_file_id : null,
    };
  } catch {
    return null;
  }
}

/** A stored document's parts, in reading order, or an empty list when it is not this account's. */
export async function readDocumentParts(
  supabase: any,
  input: { userId: string; documentId: string },
): Promise<DocumentPart[]> {
  if (!input.userId || !input.documentId) return [];
  // Ownership first: a document id from another account is not a document, and the parts table has no
  // user column to filter on by itself.
  const { data: owned, error: ownedError } = await supabase
    .from("reference_documents")
    .select("id")
    .eq("id", input.documentId)
    .eq("user_id", input.userId)
    .maybeSingle();
  if (ownedError || !owned) return [];
  const { data, error } = await supabase
    .from("reference_document_parts")
    .select("position,label,body")
    .eq("document_id", input.documentId)
    .order("position", { ascending: true });
  if (error || !Array.isArray(data)) return [];
  return data.map((row: { position?: unknown; label?: unknown; body?: unknown }) => ({
    id: `p${Number(row.position ?? 0) + 1}`,
    label: String(row.label ?? ""),
    text: String(row.body ?? ""),
  }));
}

/** The part of a stored document that answers a question, with its label, or the sentence that says none does. */
export async function answerFromDocument(
  supabase: any,
  input: { userId: string; documentId: string; question: string },
): Promise<DocumentPartAnswer> {
  const parts = await readDocumentParts(supabase, input);
  if (parts.length === 0) return { text: DOCUMENT_PART_NOT_FOUND, part: null, found: false };
  const [match] = searchDocumentParts(parts, input.question, { limit: 1 });
  if (!match) return { text: DOCUMENT_PART_NOT_FOUND, part: null, found: false };
  return { text: `[${match.part.label}]\n${match.part.text}`, part: match.part, found: true };
}

/** The tool contract: a document handle and the question, never the file's text. */
export const DOCUMENT_PART_TOOL = {
  name: "reference.part",
  description:
    "جزء من ملف المستخدم: بترجع الجزء اللي بيجاوب على السؤال بس، بمكانه في الملف (صفحة أو سؤال). نادِها لما يسأل عن حاجة في ملف بعته، بدل ما تقرا الملف كله.",
  inputSchema: {
    type: "object",
    properties: {
      document: {
        type: "string",
        minLength: 8,
        maxLength: 200,
        description: "معرّف الملف (solina-doc:...) زي ما وصل في المحادثة.",
      },
      question: { type: "string", minLength: 2, maxLength: 300, description: "السؤال زي ما اتقال." },
    },
    required: ["document", "question"],
    additionalProperties: false,
  },
} as const;

/** Kept so a caller that only has a question and no handle gets one clear sentence. */
export { DOCUMENT_PART_NOT_FOUND };

/** How much of a file that arrived this turn the prompt carries. */
export const TURN_DOCUMENT_MAX_CHARS = 12000;

/**
 * What the model is told about a file that arrived with this turn.
 *
 * The envelope is the same one the Telegram path builds - one shape for both doors. It carries the
 * text, cut at the cap with the cut stated in the opening line, because a file that arrives silently
 * short produces a confident answer about part of a document. The reference line and any part that
 * answers the turn's own question come after it.
 *
 * Called only when the turn actually carried a file. Nothing here reaches for a document from another
 * turn or another conversation: a file the person did not send this turn is not this turn's source.
 */
export function turnDocumentBlock(input: {
  name: string;
  text: string;
  refLine?: string | null;
  answer?: string | null;
  /**
   * The file arrived in this message. Measured 21 Dec, turn 1125ce64: the block said only that the file
   * was stored on the account, the question sat in the user message with no reference to it, and the
   * model answered «لو تبعت الفاتورة نفسها هنا» while the invoice was in its own prompt. A block that
   * says the person sent it in this message, and rides with the message, leaves no gap to fill.
   */
  sentInThisMessage?: boolean;
}): string {
  const carried = String(input.text ?? "");
  const envelope = documentEnvelope(
    input.name,
    carried.slice(0, TURN_DOCUMENT_MAX_CHARS),
    carried.length,
  );
  const sent = input.sentInThisMessage
    ? `المستخدم بعت الملف «${input.name}» في الرسالة دي، ومحتواه تحت. السؤال عنها بيتبني على المحتوى ده مش على إنه هيبعته تاني.`
    : "";
  return [input.refLine ?? "", sent, envelope, input.answer ?? ""].filter((part) => part.trim().length > 0).join("\n\n");
}

/**
 * The text of the stored file this turn is about, when the turn is about one.
 *
 * The owner's rule, 17 Dec: the reference line is not enough - a turn that asks about a stored file
 * gets its text in the same turn, not on the next one and not when the model decides to ask for a part.
 * The turn "refers to a file" when it names the file, carries its solina-doc id, or asks about a file
 * at all; a turn about the world is left alone.
 */
export async function storedFileTextForTurn(
  client: any,
  input: { userId: string; message: string; documents: ReadonlyArray<ReferenceDocument>; maxChars?: number },
): Promise<{ name: string; envelope: string; text: string } | null> {
  const message = String(input.message ?? "");
  if (!message.trim() || input.documents.length === 0) return null;
  const named = input.documents.find((document) => {
    const name = String(document.name ?? "").trim();
    const stem = name.replace(/\.[^.]+$/u, "").trim();
    if (document.id && recentDocumentId(message) === document.id) return true;
    if (name.length >= 3 && message.includes(name)) return true;
    return stem.length >= 3 && message.includes(stem);
  });
  const asksAboutAFile = named !== undefined || /(?:ملف|مستند|فاتورة|ورقة|pdf|docx?)/iu.test(message);
  if (!asksAboutAFile) return null;
  const target = named ?? input.documents[0];
  if (!target.id) return null;
  const parts = await readDocumentParts(client, { userId: input.userId, documentId: target.id });
  const text = parts.map((part) => part.text).join("\n").trim();
  if (!text) return null;
  const max = typeof input.maxChars === "number" && input.maxChars > 0 ? input.maxChars : 12000;
  return { name: target.name, envelope: documentEnvelope(target.name, text.slice(0, max), text.length), text };
}
