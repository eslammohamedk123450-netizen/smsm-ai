// supabase/functions/_shared/documents_delivery.ts
//
// The loop could not make a file. Measured on his thread at 23:19: he asked «عايز الخلص الكتاب ده
// فpdf», the work door opened a job row, the promise rule was satisfied, and the product had no way to
// produce a PDF on that path at all - so she promised a format that could not exist. A rule that only
// stops her promising is half a fix; the other half is that the thing he asked for can be made.
//
// One tool with a format parameter, not four tools: he asked for PDF, Word, Excel and PowerPoint in
// the same breath, and a person picks a format, not a tool. A format this build cannot produce
// honestly says so and says what it can do instead - a real .xlsx is not a table drawn in a PDF, and a
// file with the wrong extension is worse than a plain refusal.
//
// The boundary, which is the owner's: the file is written inside his account and sent only into the
// conversation that asked for it. There is no argument for a destination and no way to name another
// person, so this cannot become a way to send files somewhere else.
import { assertNoCommittingTool, type LoopTool, type LoopToolResult } from "./direct_loop.ts";

export type DocumentFormat = "pdf" | "docx" | "xlsx" | "pptx";

export const DOCUMENT_FORMATS: DocumentFormat[] = ["pdf", "docx", "xlsx", "pptx"];

/** What this build can produce, and what it says when it cannot. */
export const UNSUPPORTED: Record<string, string> = {
  xlsx: "ملفات Excel مش بعرف أطلعها؛ أقدر أعملك الملخص PDF أو Word، أو أحط الأرقام في جدول في الرسالة.",
  pptx: "العرض محتاج شرائح وعناوين، ومش بعرف أطلعه من نص؛ أقدر أعملك الملخص PDF أو Word.",
};

export interface DocumentsDeliveryDeps {
  /** Renders the text to bytes. Injected so the tool can be tested without the real writers. */
  render: (format: DocumentFormat, title: string, content: string) => Promise<Uint8Array>;
  /**
   * Stores the bytes under the account's own prefix.
   *
   * `ok` means the object is in the bucket — confirmed, not assumed. A store that answers "the
   * request was accepted" and leaves nothing behind is how a reply came back at 23:34 carrying a
   * reference to a file that was never stored. `detail` says what went wrong, with the key, so the
   * step row tells the next person which failure it was.
   */
  store: (path: string, bytes: Uint8Array, mime: string) => Promise<{ ok: boolean; detail?: string }>;
  /** A name a person can read, with the extension the channel looks for. */
  nameFor?: (title: string, format: DocumentFormat) => string;
  /**
   * Records the produced file where documents already live.
   *
   * A produced document is not a third writer: it goes into reference_documents beside the files he
   * sends, the turn stays a normal turn so the judgement sees it, and if it earns a memory row that is
   * one row of kind event with the title and this id - a pointer, never a copy of the text. Returns
   * the document id, or null when the record could not be written; the file is still his either way.
   */
  record?: (input: {
    userId: string;
    conversationId: string | null;
    name: string;
    mime: string;
    chars: number;
  }) => Promise<string | null>;
}

const EXTENSION: Record<DocumentFormat, string> = { pdf: "pdf", docx: "docx", xlsx: "xlsx", pptx: "pptx" };

const MIME: Record<DocumentFormat, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

export function documentMime(format: DocumentFormat): string {
  return MIME[format];
}

/** `[name](solina-file:<encoded path>)` - the shape files.ts parses and handler.ts sends. */
export function documentReference(name: string, path: string): string {
  return `[${name}](solina-file:${encodeURIComponent(path)})`;
}

export function defaultDocumentName(title: string, format: DocumentFormat): string {
  const clean = String(title ?? "").replace(/[\\/:*?"<>|\n\r\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  return `${clean || "ملف"}.${EXTENSION[format]}`;
}

/** The format he asked for, from a word, an extension or the Arabic name of it. */
export function formatFrom(value: unknown): DocumentFormat | null {
  const text = String(value ?? "").trim().toLowerCase().replace(/^\./, "");
  if (!text) return null;
  if (/^(pdf|بيدياف|بي دي اف)$/.test(text)) return "pdf";
  if (/^(docx?|word|وورد|وارد)$/.test(text)) return "docx";
  if (/^(xlsx?|excel|اكسل|إكسل)$/.test(text)) return "xlsx";
  if (/^(pptx?|powerpoint|بوربوينت|عرض)$/.test(text)) return "pptx";
  return null;
}

export function documentsDeliveryTool(deps: DocumentsDeliveryDeps): LoopTool {
  const tool: LoopTool = {
    name: "file.make",
    line:
      "بتعمل ملف من نص انت كتبتيه وتوصّليه له في المحادثة دي. arguments: format (pdf أو docx أو xlsx أو pptx)، title (مطلوب)، content (مطلوب، النص كامل). الرد بيرجّعلك سطر المرجع، انسخه في ردك زي ما هو.",
    kind: "write-own",
    args: ["format", "title", "content"],
    async run(args, ctx): Promise<LoopToolResult> {
      const content = String(args.content ?? "").trim();
      const title = String(args.title ?? "").trim();
      const format = formatFrom(args.format) ?? "pdf";
      if (!content) return { ok: false, code: "empty_content", sentence: "مفيش نص أعمل منه الملف" };
      if (!ctx.userId) return { ok: false, code: "no_account", sentence: "مش عارفة أحفظ الملف لمين" };
      const unsupported = UNSUPPORTED[format];
      if (unsupported) return { ok: false, code: `unsupported_${format}`, sentence: unsupported };
      let bytes: Uint8Array;
      try {
        bytes = await deps.render(format, title, content);
      } catch {
        return { ok: false, code: "render_failed", sentence: "مقدرتش أجهّز الملف" };
      }
      if (!bytes || bytes.byteLength === 0) return { ok: false, code: "render_empty", sentence: "الملف طلع فاضي" };
      const name = (deps.nameFor ?? defaultDocumentName)(title, format);
      // The account's own prefix: files.ts refuses any reference outside it, so this is what keeps
      // the file inside his account as much as the store does.
      const path = `${ctx.userId}/files/${crypto.randomUUID()}.${EXTENSION[format]}`;
      const stored = await deps.store(path, bytes, documentMime(format)).catch((error) => ({
        ok: false as const,
        detail: `store threw: ${String((error as Error)?.message ?? error).slice(0, 120)}`,
      }));
      if (!stored.ok) {
        return {
          ok: false,
          code: "store_failed",
          sentence: "مقدرتش أحفظ الملف",
          // The key, and what the store answered: without it the next turn cannot tell a refusal
          // from a write that went somewhere else, and somebody has to go looking with a service key.
          detail: `key=${path} ${stored.detail ?? "store refused"}`,
        };
      }
      const reference = documentReference(name, path);
      // Where documents already live, so the turn that produced it can name it later. A record that
      // fails costs the pointer, not the file: he asked for a document, and he gets one.
      const documentId = deps.record
        ? await deps.record({
          userId: ctx.userId,
          conversationId: ctx.conversationId ?? null,
          name,
          mime: documentMime(format),
          chars: content.length,
        }).catch(() => null)
        : null;
      return {
        ok: true,
        data: { format, name, bytes: bytes.byteLength, reference, documentId },
        // The file is his and the sentence to him is right, but the row must say whether the pointer
        // landed: an ok row with a null id past the truncation is how a lost record read as success.
        fields: {
          format,
          name,
          bytes: bytes.byteLength,
          reference,
          document_id: documentId,
          recorded: documentId !== null,
        },
        sentence: `الملف اتعمل. السطر اللي تبعته في ردك زي ما هو: ${reference}`,
      };
    },
  };
  assertNoCommittingTool([tool]);
  return tool;
}
