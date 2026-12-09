// Drive: the person's own connected Google Drive, through named Composio tool slugs.
//
// The three lookup skills are `read` and act alone: they look at or copy something the person
// already owns. Nothing here is uploaded, shared, renamed or deleted, so nothing carries an
// approval step. Sharing a file and deleting one are not skills that act at all: they are
// `hand_back`, and only return the exact steps. Like calendar, these run only on HIS connected
// account and refuse when it is not connected.
import { fail, int, str, type SkillResult, type SkillSpec } from "../types.ts";
import {
  asRecord,
  formatMoment,
  normalizeDriveFile,
  recordList,
  runWorkspaceTool,
  WorkspaceError,
  type DriveFile,
} from "../lib/google_workspace.ts";

const ZONE = "Africa/Cairo";
const MAX_READ_CHARS = 20000;
/** Files that actually hold text. A content search that returned folders and images would be
 *  answering a question nobody asked. */
const CONTENT_ONLY_FILTER = "(mimeType = 'application/vnd.google-apps.document' or mimeType = 'application/vnd.google-apps.spreadsheet' or mimeType = 'application/vnd.google-apps.presentation' or mimeType contains 'text/' or mimeType = 'application/pdf')";
/** Fixed, and deliberately without `permissions`: who a file is shared with is not this skill's
 *  business, and asking for it would put an ACL in a chat transcript. */
const METADATA_FIELDS = "id,name,mimeType,size,modifiedTime,createdTime,webViewLink,shared,owners(displayName)";
const MAX_TREE_DEPTH = 4;
const MAX_TREE_ENTRIES = 80;
const NOT_CONNECTED =
  "محتاج أربط جوجل درايف بتاعك الأول عشان أقدر أوصل لملفاتك. اربطه من شاشة التطبيقات المتصلة، وبعدها ارجع لي.";
const TOOL_FAILED = "جوجل درايف رفض الطلب أو مش راضي يرد دلوقتي، فما عملتش حاجة. جرّب تاني بعد شوية.";

const GOOGLE_NATIVE_EXPORTS: Record<string, string> = {
  "application/vnd.google-apps.document": "text/plain",
  "application/vnd.google-apps.spreadsheet": "text/csv",
  "application/vnd.google-apps.presentation": "text/plain",
};

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(Math.trunc(parsed), min), max);
}

function refusal(error: unknown): SkillResult {
  if (error instanceof WorkspaceError) {
    if (error.failure === "not_connected" || error.failure === "no_connection_service") return fail(NOT_CONNECTED, "not_connected");
    if (error.failure === "ambiguous_account") return fail("فيه أكتر من حساب درايف متصل، ومش عارف أشتغل على أنهي واحد. سيب حساب واحد متصل وجرب تاني.", "ambiguous_account");
    if (error.failure === "tool_not_allowed") return fail("الأداة دي مش مسموح للوكيل يستخدمها.", "tool_not_allowed");
  }
  return fail(TOOL_FAILED, "tool_failed");
}

/** A Drive query string literal: backslash and quote escaped, nothing else interpreted. */
function driveQuote(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function isTextMime(mimeType: string): boolean {
  return mimeType.startsWith("text/")
    || mimeType === "application/json"
    || mimeType === "application/xml"
    || mimeType === "application/csv";
}

function sizeText(bytes: number | null): string {
  if (bytes === null) return "";
  if (bytes < 1024) return ` (${bytes} بايت)`;
  if (bytes < 1024 * 1024) return ` (${Math.round(bytes / 1024)} كيلو)`;
  return ` (${(bytes / (1024 * 1024)).toFixed(1)} ميجا)`;
}

function fileLine(file: DriveFile): string {
  const when = file.modifiedTime ? `، آخر تعديل ${formatMoment(file.modifiedTime, ZONE)}` : "";
  return `- ${file.name}${sizeText(file.size)}${when} — ${file.mimeType}`;
}

/** The text a file tool returned, or null when the payload is not text we can read. */
function contentText(payload: unknown): string | null {
  const record = asRecord(payload);
  for (const key of ["downloaded_file_content", "exported_file_content", "content", "data", "text"]) {
    const value = record[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  if (typeof payload === "string" && payload.length > 0) return payload;
  return null;
}

/** Bytes out of a download payload: a data URL, a plain base64 body, or a link to fetch. */
async function contentBytes(
  payload: unknown,
  httpFetch: ((input: string | URL | Request, init?: RequestInit) => Promise<Response>) | undefined,
): Promise<Uint8Array | null> {
  const record = asRecord(payload);
  for (const key of ["download_url", "url", "webContentLink"]) {
    const link = record[key];
    if (typeof link === "string" && /^https?:\/\//i.test(link) && httpFetch) {
      const response = await httpFetch(link);
      if (!response.ok) return null;
      return new Uint8Array(await response.arrayBuffer());
    }
  }
  const text = contentText(payload);
  if (!text) return null;
  const dataUrl = /^data:([^;]+);base64,(.*)$/s.exec(text);
  const base64 = dataUrl ? dataUrl[2] : text;
  try {
    const binary = atob(base64.replace(/\s+/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    // Not base64: a plain text body is still a real file, so keep its UTF-8 bytes.
    return new TextEncoder().encode(text);
  }
}

async function metadataOf(
  ctx: Parameters<typeof runWorkspaceTool>[0],
  fileId: string,
): Promise<DriveFile> {
  const payload = await runWorkspaceTool(ctx, "googledrive", "GOOGLEDRIVE_GET_FILE_METADATA", {
    fileId,
    fields: "id,name,mimeType,size,modifiedTime,webViewLink",
    supportsAllDrives: true,
  });
  return normalizeDriveFile(payload);
}

export const DRIVE_SKILLS: SkillSpec[] = [
  {
    id: "drive.search",
    title: "بحث في الملفات",
    family: "drive",
    description:
      "يبحث في ملفات جوجل درايف بالاسم أو المحتوى. استخدمها لما يسأل المستخدم عن ملف عنده، وبعدها drive.read_file أو drive.download بالمعرّف اللي ترجعه.",
    runner: "llm",
    effect: "read",
    tier: "act",
    toolPath: "composio:GOOGLEDRIVE_FIND_FILE",
    props: {
      query: str("الكلمة أو اسم الملف"),
      max_results: int("أقصى عدد نتائج (1-50)"),
    },
    required: ["query"],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googledrive",
    status: "ported_needs_key",
    needs: ["a connected Google Drive account"],
    notes: "قراءة فقط: تعمل لوحدها على حساب المستخدم المتصل. البحث بيشمل المحتوى، مش الاسم بس.",
    run: async (input, ctx) => {
      const query = String(input.query ?? "").trim();
      if (!query) return fail("محتاج الكلمة اللي أدور بيها.", "no_query");
      let payload: unknown;
      try {
        payload = await runWorkspaceTool(ctx, "googledrive", "GOOGLEDRIVE_FIND_FILE", {
          q: `trashed = false and fullText contains '${query.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`,
          pageSize: clampInt(input.max_results, 20, 1, 50),
          supportsAllDrives: true,
        });
      } catch (error) {
        return refusal(error);
      }
      const files = recordList(payload, ["files", "items", "result"]).map(normalizeDriveFile).filter((file) => file.id);
      return {
        ok: true,
        text: files.length === 0
          ? `مفيش ملفات فيها «${query}» في درايف.`
          : `لقيت ${files.length} ملف:\n${files.map(fileLine).join("\n")}`,
        data: { query, files },
      };
    },
  },
  {
    id: "drive.read_file",
    title: "قراءة ملف",
    family: "drive",
    description:
      "يقرأ نص ملف من جوجل درايف (مستند جوجل أو ملف نصي). استخدمها لما يطلب المستخدم يقرأ أو يلخص أو يستخرج حاجة من ملف. الملفات اللي مش نصية بترجع رسالة توجّه لـ drive.download.",
    runner: "llm",
    effect: "read",
    tier: "act",
    toolPath: "composio:GOOGLEDRIVE_EXPORT_GOOGLE_WORKSPACE_FILE",
    props: {
      file_id: str("معرّف الملف من drive.search"),
      max_chars: int("أقصى عدد حروف ترجع (افتراضي 20000)"),
    },
    required: ["file_id"],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googledrive",
    status: "ported_needs_key",
    needs: ["a connected Google Drive account"],
    notes:
      "قراءة فقط: تعمل لوحدها. مستند جوجل بيتصدّر نص، والملف النصي بيتنزّل زي ما هو، والبايناري بيترفض ويوجّه لـ drive.download.",
    run: async (input, ctx) => {
      const fileId = String(input.file_id ?? "").trim();
      if (!fileId) return fail("محتاج معرّف الملف. دوّر عليه الأول بـ drive.search.", "no_file");
      let file: DriveFile;
      try {
        file = await metadataOf(ctx, fileId);
      } catch (error) {
        return refusal(error);
      }
      const exportMime = GOOGLE_NATIVE_EXPORTS[file.mimeType] ?? null;
      if (!exportMime && !isTextMime(file.mimeType)) {
        return fail(
          `«${file.name}» ملف ${file.mimeType} ومش نص، فمش هينفع أقرأه كنص. أقدر أنزّله بـ drive.download.`,
          "binary_file",
        );
      }
      let payload: unknown;
      try {
        payload = exportMime
          ? await runWorkspaceTool(ctx, "googledrive", "GOOGLEDRIVE_EXPORT_GOOGLE_WORKSPACE_FILE", { fileId, mimeType: exportMime })
          : await runWorkspaceTool(ctx, "googledrive", "GOOGLEDRIVE_DOWNLOAD_FILE", { fileId });
      } catch (error) {
        return refusal(error);
      }
      const text = contentText(payload);
      if (text === null) {
        return fail("الملف رجع بشكل مش مفهوم، فما قرأتش حاجة منه. جرّب تنزّله بـ drive.download.", "unreadable_content");
      }
      const limit = clampInt(input.max_chars, MAX_READ_CHARS, 500, 60000);
      const body = text.slice(0, limit);
      const truncated = text.length > body.length;
      return {
        ok: true,
        text: `«${file.name}»${exportMime ? " (متصرّد نص)" : ""}:\n\n${body}${truncated ? "\n\n…الملف أطول من كده، اطلب الجزء اللي يهمك." : ""}`,
        data: { file_id: file.id, name: file.name, mime_type: file.mimeType, chars: text.length, truncated },
      };
    },
  },
  {
    id: "drive.download",
    title: "تنزيل ملف",
    family: "drive",
    description:
      "ينزّل ملف من جوجل درايف ويرجّع رابط خاص للمستخدم. استخدمها لما يطلب الملف نفسه، أو لما drive.read_file يقول إن الملف مش نصي.",
    runner: "llm",
    effect: "read",
    tier: "act",
    toolPath: "composio:GOOGLEDRIVE_DOWNLOAD_FILE",
    props: {
      file_id: str("معرّف الملف من drive.search"),
    },
    required: ["file_id"],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googledrive",
    status: "ported_needs_key",
    needs: ["a connected Google Drive account"],
    notes: "قراءة فقط: تعمل لوحدها. مستند جوجل بيتصدّر PDF. الملف بيتحفظ خاص ويرجع لينك مؤقت.",
    run: async (input, ctx) => {
      const fileId = String(input.file_id ?? "").trim();
      if (!fileId) return fail("محتاج معرّف الملف. دوّر عليه الأول بـ drive.search.", "no_file");
      let file: DriveFile;
      try {
        file = await metadataOf(ctx, fileId);
      } catch (error) {
        return refusal(error);
      }
      const exportMime = GOOGLE_NATIVE_EXPORTS[file.mimeType] ? "application/pdf" : null;
      let payload: unknown;
      try {
        payload = await runWorkspaceTool(ctx, "googledrive", "GOOGLEDRIVE_DOWNLOAD_FILE", {
          fileId,
          ...(exportMime ? { mime_type: exportMime } : {}),
        });
      } catch (error) {
        return refusal(error);
      }
      const bytes = await contentBytes(payload, ctx.httpFetch);
      if (!bytes || bytes.byteLength === 0) {
        return fail("الملف رجع بشكل مش مفهوم، فما حفظتش نسخة ناقصة. جرّب تاني بعد شوية.", "unreadable_content");
      }
      if (!ctx.upload) {
        return fail("مفيش مكان خاص أحفظ فيه الملف دلوقتي، فمش هبعتلك لينك مش مضمون. جرّب تاني بعد شوية.", "no_storage");
      }
      const filename = exportMime ? `${file.name}.pdf` : file.name;
      const mimeType = exportMime ?? file.mimeType;
      const stored = await ctx.upload({ bytes, filename, mime: mimeType });
      return {
        ok: true,
        text: `تم تنزيل «${filename}» (${Math.max(1, Math.round(bytes.byteLength / 1024))} كيلو).\n${stored.url}`,
        files: [{ name: filename, url: stored.url, mime: mimeType, bytes: bytes.byteLength }],
        data: { file_id: file.id, name: filename, mime_type: mimeType, path: stored.path },
      };
    },
  },
  // -------------------------------------------------------------------------
  // hand_back: giving someone access to a file, and deleting it, are his calls.
  // These run nothing; they return the steps and say so.
  // -------------------------------------------------------------------------
  {
    id: "drive.share_file",
    title: "خطوات مشاركة ملف",
    family: "drive",
    description:
      "يجهّز خطوات مشاركة ملف أو فولدر من جوجل درايف مع شخص أو بلينك. ما بيشاركش حاجة بنفسه. استخدمها لما يطلب إن حد يشوف ملف أو يعدّله.",
    runner: "llm",
    effect: "read",
    tier: "hand_back",
    props: {
      file_name: str("اسم الملف أو الفولدر اللي هيتشارك"),
      person: str("اسم أو إيميل الشخص، أو «أي حد معاه اللينك»"),
      role: str("الصلاحية: يشوف بس، أو يعلّق، أو يعدّل"),
    },
    required: ["file_name", "person"],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.googledrive (the sharing tools are deliberately absent)",
    status: "ported_needs_key",
    needs: ["a connected Google Drive account to find the file"],
    notes:
      "تسليم: ما بتنفذش أي أداة أصلاً. المشاركة بتفتح الملف على حد تاني، ولينك «أي حد معاه اللينك» معناه إن اللينك نفسه هو الصلاحية.",
    run: async (input) => {
      const fileName = String(input.file_name ?? "").trim();
      if (!fileName) return fail("محتاج اسم الملف اللي هيتشارك.", "no_file");
      const person = String(input.person ?? "").trim();
      if (!person) return fail("محتاج اسم أو إيميل الشخص اللي هيشوف الملف.", "no_person");
      const role = String(input.role ?? "").trim() || "يشوف بس";
      return {
        ok: true,
        text: [
          `ما شاركتش «${fileName}». دي الخطوات:`,
          "1. افتح drive.google.com، ودوس كليك يمين على الملف ثم Share (أو زرار المشاركة).",
          `2. ضيف ${person}، واختار الصلاحية: ${role}.`,
          "3. لو «أي حد معاه اللينك»: أي حد يوصل للينك يفتح الملف، فاللينك نفسه بيمشي مقام الصلاحية.",
          "4. لو الملف فيه بيانات حساسة، شارك مع الشخص بعينه مش بلينك.",
        ].join("\n"),
        data: { handoff: true, file_name: fileName, person, role },
      };
    },
  },
  {
  {
    id: "drive.search_content",
    title: "بحث جوه محتوى الملفات",
    family: "drive",
    description:
      "يدور على كلمة جوه محتوى ملفات جوجل درايف (مستندات وجداول وPDF وملفات نصية)، مش في الاسم بس. استخدمها لما المستخدم يقول «فين الملف اللي فيه…» بدل ما يدور باسم الملف.",
    runner: "llm",
    effect: "read",
    tier: "act",
    toolPath: "composio:GOOGLEDRIVE_FIND_FILE",
    props: {
      query: str("الكلمة أو الجملة اللي بيدور عليها جوه الملفات"),
      max_results: int("أقصى عدد نتائج (1-50)"),
    },
    required: ["query"],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googledrive",
    status: "ported_needs_key",
    needs: ["a connected Google Drive account"],
    notes:
      "قراءة فقط: تعمل لوحدها. البحث في المحتوى (fullText) ومحدود بأنواع الملفات اللي ليها نص، فالمجلدات والصور والملفات التنفيذية مش بترجع.",
    run: async (input, ctx) => {
      const query = String(input.query ?? "").trim();
      if (!query) return fail("محتاج الكلمة اللي أدور بيها.", "no_query");
      let payload: unknown;
      try {
        payload = await runWorkspaceTool(ctx, "googledrive", "GOOGLEDRIVE_FIND_FILE", {
          q: `trashed = false and fullText contains '${driveQuote(query)}' and ${CONTENT_ONLY_FILTER}`,
          pageSize: clampInt(input.max_results, 20, 1, 50),
          supportsAllDrives: true,
        });
      } catch (error) {
        return refusal(error);
      }
      const files = recordList(payload, ["files", "items", "result"]).map(normalizeDriveFile).filter((file) => file.id);
      return {
        ok: true,
        text: files.length === 0
          ? `مفيش ملفات فيها «${query}» جوه المحتوى.`
          : `لقيت ${files.length} ملف فيهم «${query}» جوه المحتوى:\n${files.map(fileLine).join("\n")}`,
        data: { query, files },
      };
    },
  },
  {
    id: "drive.delete_file",
    title: "خطوات حذف ملف نهائياً",
    family: "drive",
    description:
      "يجهّز خطوات حذف ملف من جوجل درايف نهائياً (مش مجرد نقله للسلة). ما بيحذفش حاجة بنفسه. استخدمها بس لما يطلب حذف نهائي صراحة.",
    runner: "llm",
    effect: "read",
    tier: "hand_back",
    props: {
      file_name: str("اسم الملف اللي هيتحذف"),
    },
    required: ["file_name"],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.googledrive (delete is deliberately absent)",
    status: "ported_needs_key",
    needs: ["a connected Google Drive account to find the file"],
    notes: "تسليم: ما بتنفذش أي أداة أصلاً. الحذف النهائي مش بيرجع، فقراره هو.",
    run: async (input) => {
      const fileName = String(input.file_name ?? "").trim();
      if (!fileName) return fail("محتاج اسم الملف اللي هيتحذف.", "no_file");
      return {
        ok: true,
        text: [
          `ما حذفتش «${fileName}». دي الخطوات:`,
          "1. افتح drive.google.com، ودوس كليك يمين على الملف ثم Remove (نقله للسلة).",
          "2. من السلة، اختار الملف ودوس Delete forever (أو Empty trash).",
          "3. الملف بيفضل في السلة فترة وبيتمسح بعدها تلقائياً، وتقدر ترجعه من السلة قبل كده. بعد الحذف النهائي مفيش رجوع.",
          "4. لو الملف مشترك مع حد، الحذف بيشيله من عندهم كمان.",
        ].join("\n"),
        data: { handoff: true, file_name: fileName },
      };
    },
  },
  {
    id: "drive.folder_tree",
    title: "شجرة مجلد",
    family: "drive",
    description:
      "يقرأ محتويات مجلد في جوجل درايف بالمستويات اللي تحته، لحد أربع مستويات. استخدمها لما المستخدم يسأل «إيه اللي جوه المجلد ده» أو عايز يشوف ترتيب ملفاته.",
    runner: "llm",
    effect: "read",
    tier: "act",
    toolPath: "composio:GOOGLEDRIVE_FIND_FILE",
    props: {
      folder_id: str("معرّف المجلد، وافتراضيه root (جذر درايف)"),
      depth: int("عدد المستويات اللي تنزل (1-4، والافتراضي 2)"),
      max_per_folder: int("أقصى عدد عناصر في كل مجلد (1-100)"),
    },
    required: [],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googledrive",
    status: "ported_needs_key",
    needs: ["a connected Google Drive account"],
    notes:
      "قراءة فقط: تعمل لوحدها. العمق محدود بأربع مستويات وبإجمالي 80 عنصر، ولو فيه أكتر بتقول إن فيه أكتر بدل ما تكمّل.",
    run: async (input, ctx) => {
      const rootId = typeof input.folder_id === "string" && input.folder_id.trim() ? input.folder_id.trim() : "root";
      const depth = clampInt(input.depth, 2, 1, MAX_TREE_DEPTH);
      const perFolder = clampInt(input.max_per_folder, 50, 1, 100);
      const lines: string[] = [];
      const visited = new Set<string>();
      let entries = 0;
      let folders = 0;
      let truncated = false;
      let frontier: Array<{ id: string; level: number }> = [{ id: rootId, level: 0 }];
      while (frontier.length > 0 && !truncated) {
        const next: Array<{ id: string; level: number }> = [];
        for (const folder of frontier) {
          if (folder.level >= depth || visited.has(folder.id)) continue;
          visited.add(folder.id);
          let payload: unknown;
          try {
            payload = await runWorkspaceTool(ctx, "googledrive", "GOOGLEDRIVE_FIND_FILE", {
              q: `'${driveQuote(folder.id)}' in parents and trashed = false`,
              pageSize: perFolder,
              fields: "files(id,name,mimeType)",
              supportsAllDrives: true,
            });
          } catch (error) {
            return refusal(error);
          }
          const children = recordList(payload, ["files", "items", "result"]).map(normalizeDriveFile).filter((child) => child.id);
          for (const child of children) {
            if (entries >= MAX_TREE_ENTRIES) {
              truncated = true;
              break;
            }
            entries += 1;
            const isFolder = child.mimeType === "application/vnd.google-apps.folder";
            if (isFolder) folders += 1;
            lines.push(`${"  ".repeat(folder.level + 1)}- ${child.name}${isFolder ? " (مجلد)" : ""}`);
            if (isFolder) next.push({ id: child.id, level: folder.level + 1 });
          }
          if (truncated) break;
        }
        frontier = next;
      }
      const head = lines.length === 0
        ? "المجلد فاضي أو مش لاقي حاجة جواه."
        : `في ${entries} عنصر منهم ${folders} مجلد، لحد ${depth} مستويات:`;
      return {
        ok: true,
        text: [
          head,
          ...lines,
          truncated ? `وقف عند ${MAX_TREE_ENTRIES} عنصر؛ فيه أكتر من كده.` : "",
        ].filter((line) => line.length > 0).join("\n"),
        data: { folder_id: rootId, depth, entries, folders, truncated },
      };
    },
  },
  {
    id: "drive.file_metadata",
    title: "بيانات ملف",
    family: "drive",
    description:
      "يقرأ بيانات ملف في جوجل درايف: الاسم والنوع والحجم وتواريخ الإنشاء والتعديل وصاحبه واللينك. استخدمها لما يسأل عن تفاصيل ملف من غير ما يقرأ محتواه.",
    runner: "llm",
    effect: "read",
    tier: "act",
    toolPath: "composio:GOOGLEDRIVE_GET_FILE_METADATA",
    props: {
      file_id: str("معرّف الملف من drive.search"),
    },
    required: ["file_id"],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googledrive",
    status: "ported_needs_key",
    needs: ["a connected Google Drive account"],
    notes:
      "قراءة فقط: تعمل لوحدها. بتطلب قائمة حقول ثابتة، ومش بتطلب صلاحيات المشاركة (permissions) ولا أي حاجة عن اللي الملف متشارك معاهم.",
    run: async (input, ctx) => {
      const fileId = String(input.file_id ?? "").trim();
      if (!fileId) return fail("محتاج معرّف الملف. دوّر عليه الأول بـ drive.search.", "no_file");
      let payload: unknown;
      try {
        payload = await runWorkspaceTool(ctx, "googledrive", "GOOGLEDRIVE_GET_FILE_METADATA", {
          fileId,
          fields: METADATA_FIELDS,
          supportsAllDrives: true,
        });
      } catch (error) {
        return refusal(error);
      }
      const file = normalizeDriveFile(payload);
      const record = asRecord(payload);
      const owners = Array.isArray(record.owners)
        ? record.owners.map((entry) => String(asRecord(entry).displayName ?? "").trim()).filter((name) => name.length > 0)
        : [];
      const created = typeof record.createdTime === "string" ? formatMoment(record.createdTime, ZONE) : null;
      const shared = record.shared === true;
      return {
        ok: true,
        text: [
          `«${file.name}» — ${file.mimeType}${sizeText(file.size)}`,
          created ? `اتعمل: ${created}` : "",
          file.modifiedTime ? `آخر تعديل: ${formatMoment(file.modifiedTime, ZONE)}` : "",
          owners.length > 0 ? `صاحبه: ${owners.join("، ")}` : "",
          shared ? "الملف متشارك مع حد." : "الملف مش متشارك.",
          file.webViewLink ?? "",
        ].filter((line) => line.length > 0).join("\n"),
        data: {
          file_id: file.id,
          name: file.name,
          mime_type: file.mimeType,
          size: file.size,
          created,
          modified: file.modifiedTime,
          owners,
          shared,
          link: file.webViewLink,
        },
      };
    },
  },
];
