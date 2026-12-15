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

/** The most one document may be split into. A 500-page book is not a chat turn's worth of parts. */
export const MAX_DOCUMENT_PARTS = 80;
/** The most text one part carries. It is what a turn pays for when the part is carried. */
export const DOCUMENT_PART_CHARS = 1200;

const OPEN = /<<solina-file(?:\s+name="([^"]*)")?\s*>>/u;
const CLOSE = "<</solina-file>>";
const DOCUMENT_ID = /solina-doc:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/giu;

/** The envelope the channel wraps a document in. */
export function documentEnvelope(name: string, text: string): string {
  const safeName = String(name ?? "ملف").replace(/"/gu, " ");
  return `<<solina-file name="${safeName}">>\n${String(text ?? "").trim()}\n${CLOSE}`;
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
}

export interface StoredDocument {
  id: string;
  name: string;
  parts: number;
  chars: number;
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
  const parts = splitDocumentParts(text, { maxChars: DOCUMENT_PART_CHARS }).slice(0, MAX_DOCUMENT_PARTS);
  if (parts.length === 0) return null;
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
  return { id, name: input.name, parts: parts.length, chars: text.length, labels: parts.map((part) => part.label) };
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
