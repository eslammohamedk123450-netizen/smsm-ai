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
  if (!input.userId || !input.conversationId) return null;
  try {
    const { data, error } = await client
      .from("reference_documents")
      .select("id,name,telegram_file_id")
      .eq("user_id", input.userId)
      .eq("conversation_id", input.conversationId)
      .order("created_at", { ascending: false })
      .limit(1);
    if (error || !Array.isArray(data) || data.length === 0) return null;
    const row = data[0] as { id?: unknown; name?: unknown; telegram_file_id?: unknown };
    if (typeof row.id !== "string") return null;
    return {
      id: row.id,
      name: String(row.name ?? "ملف"),
      telegramFileId: typeof row.telegram_file_id === "string" ? row.telegram_file_id : null,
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

/** The nouns a turn uses when it is asking about a file rather than about the world. */
const FILE_NOUN = /(?:ملف|مستند|فاتورة|ورقة|pdf|docx?|attachment|file)/iu;

/**
 * Does this turn ask about a stored file?
 *
 * The owner's limit on the chat route is explicit: when the turn does not refer to a file, nothing is
 * put in. There is no field on the message that says "this is about the document", so the test is the
 * one thing the person actually typed - a file noun, the document's own name, or its id. It is a
 * predicate over words by necessity, and it decides only whether context is offered, never what the
 * answer may say.
 */
export function turnRefersToStoredFile(message: string, document: { id: string; name: string }): boolean {
  const text = String(message ?? "");
  if (!text.trim()) return false;
  if (recentDocumentId(text) === document.id) return true;
  const name = String(document.name ?? "").trim();
  if (name.length >= 3 && text.includes(name)) return true;
  const stem = name.replace(/\.[^.]+$/u, "").trim();
  if (stem.length >= 3 && text.includes(stem)) return true;
  return FILE_NOUN.test(text);
}

/**
 * The newest document kept for this account: the turn's own conversation first, then a document kept
 * with no conversation.
 *
 * The second case is not a fallback for tidiness. On 17 Dec the invoice file was stored with
 * `conversation_id` NULL and every chat turn opens a new conversation, so a conversation-only lookup
 * found nothing while the text sat in the table.
 */
export async function newestStoredDocument(
  client: any,
  input: { userId: string; conversationId: string | null },
): Promise<{ id: string; name: string } | null> {
  if (!input.userId) return null;
  if (input.conversationId) {
    const own = await newestDocumentForConversation(client, {
      userId: input.userId,
      conversationId: input.conversationId,
    }).catch(() => null);
    if (own) return { id: own.id, name: own.name };
  }
  try {
    const { data, error } = await client
      .from("reference_documents")
      .select("id,name")
      .eq("user_id", input.userId)
      .is("conversation_id", null)
      .order("created_at", { ascending: false })
      .limit(1);
    if (error || !Array.isArray(data) || data.length === 0) return null;
    const row = data[0] as { id?: unknown; name?: unknown };
    if (typeof row.id !== "string") return null;
    return { id: row.id, name: String(row.name ?? "ملف") };
  } catch {
    return null;
  }
}

/** How much of a stored file the chat prompt carries, unless the caller says otherwise. */
export const CHAT_DOCUMENT_MAX_CHARS = 12000;

/**
 * The stored document this turn should see, as the same envelope the Telegram path builds.
 *
 * Same account, newest document, capped, and only when the turn refers to a file. Same
 * `documentEnvelope` the channel uses - one envelope, so the two paths cannot drift into two shapes.
 */
export async function storedFileEnvelopeForTurn(
  client: any,
  input: { userId: string; conversationId: string | null; message: string; maxChars?: number },
): Promise<{ envelope: string; id: string; name: string; chars: number } | null> {
  const document = await newestStoredDocument(client, {
    userId: input.userId,
    conversationId: input.conversationId,
  });
  if (!document) return null;
  if (!turnRefersToStoredFile(input.message, document)) return null;
  const parts = await readDocumentParts(client, { userId: input.userId, documentId: document.id });
  const text = parts.map((part) => part.text).join("\n").trim();
  if (!text) return null;
  const max = typeof input.maxChars === "number" && input.maxChars > 0 ? input.maxChars : CHAT_DOCUMENT_MAX_CHARS;
  return {
    envelope: documentEnvelope(document.name, text.slice(0, max), text.length),
    id: document.id,
    name: document.name,
    chars: text.length,
  };
}
