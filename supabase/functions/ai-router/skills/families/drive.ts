// Drive: the person's own files, read and downloaded through exact Google endpoints.
//
// Every skill here is `read`: it looks at or copies something the person already owns. Nothing is
// uploaded, shared, renamed or deleted, so nothing here needs an approval step.
import { fail, int, str, type SkillResult, type SkillSpec } from "../types.ts";
import {
  downloadDriveFile,
  driveFileMetadata,
  formatMoment,
  readDriveFileText,
  resolveGoogleToken,
  searchDriveFiles,
  type DriveFile,
  type GoogleClient,
} from "../lib/google.ts";

const NO_DRIVE =
  "محتاج أربط جوجل درايف الأول عشان أقدر أوصل لملفاتك. اربطه من شاشة التطبيقات المتصلة.";
const ZONE = "Africa/Cairo";
const MAX_READ_CHARS = 20000;

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(Math.trunc(parsed), min), max);
}

function clientFor(ctx: { googleAccessToken?: Partial<Record<"calendar" | "drive", string>>; httpFetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response> }): GoogleClient | null {
  const token = resolveGoogleToken("drive", ctx);
  if (!token) return null;
  return { token, fetchImpl: ctx.httpFetch };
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

export const DRIVE_SKILLS: SkillSpec[] = [
  {
    id: "drive.search",
    title: "بحث في الملفات",
    family: "drive",
    description:
      "يبحث في ملفات جوجل درايف بالاسم أو المحتوى. استخدمها لما يسأل المستخدم عن ملف عنده، وبعدها drive.read_file أو drive.download بالمعرّف اللي ترجعه.",
    runner: "llm",
    effect: "read",
    toolPath: "GET https://www.googleapis.com/drive/v3/files",
    props: {
      query: str("الكلمة أو اسم الملف"),
      max_results: int("أقصى عدد نتائج (1-50)"),
    },
    required: ["query"],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googledrive",
    status: "ported_needs_key",
    needs: ["GOOGLE_DRIVE_TOKEN in the function secrets"],
    notes: "قراءة فقط: تعمل لوحدها. البحث بيشمل المحتوى، مش الاسم بس.",
    run: async (input, ctx) => {
      const client = clientFor(ctx);
      if (!client) return fail(NO_DRIVE, "not_connected");
      const query = String(input.query ?? "").trim();
      if (!query) return fail("محتاج الكلمة اللي أدور بيها.", "no_query");
      const files = await searchDriveFiles(client, { query, maxResults: clampInt(input.max_results, 20, 1, 50) });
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
    toolPath: "GET https://www.googleapis.com/drive/v3/files/{fileId}/export",
    props: {
      file_id: str("معرّف الملف من drive.search"),
      max_chars: int("أقصى عدد حروف ترجع (افتراضي 20000)"),
    },
    required: ["file_id"],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googledrive",
    status: "ported_needs_key",
    needs: ["GOOGLE_DRIVE_TOKEN in the function secrets"],
    notes: "قراءة فقط: تعمل لوحدها. مستند جوجل بيتصدّر نص، والملف النصي بيتقري زي ما هو، والبايناري بيترفض.",
    run: async (input, ctx) => {
      const client = clientFor(ctx);
      if (!client) return fail(NO_DRIVE, "not_connected");
      const fileId = String(input.file_id ?? "").trim();
      if (!fileId) return fail("محتاج معرّف الملف. دوّر عليه الأول بـ drive.search.", "no_file");
      const file = await driveFileMetadata(client, fileId);
      let text: string;
      let exported: boolean;
      try {
        ({ text, exported } = await readDriveFileText(client, file));
      } catch (error) {
        if (error instanceof Error && error.message === "binary_file") {
          return fail(
            `«${file.name}» ملف ${file.mimeType} ومش نص، فمش هينفع أقرأه كنص. أقدر أنزّله بـ drive.download.`,
            "binary_file",
          );
        }
        throw error;
      }
      const limit = clampInt(input.max_chars, MAX_READ_CHARS, 500, 60000);
      const body = text.slice(0, limit);
      const truncated = text.length > body.length;
      return {
        ok: true,
        text: `«${file.name}»${exported ? " (متصرّد نص)" : ""}:\n\n${body}${truncated ? "\n\n…الملف أطول من كده، اطلب الجزء اللي يهمك." : ""}`,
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
    toolPath: "GET https://www.googleapis.com/drive/v3/files/{fileId}?alt=media",
    props: {
      file_id: str("معرّف الملف من drive.search"),
    },
    required: ["file_id"],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googledrive",
    status: "ported_needs_key",
    needs: ["GOOGLE_DRIVE_TOKEN in the function secrets"],
    notes: "قراءة فقط: تعمل لوحدها. مستند جوجل بيتصدّر PDF. الملف بيتحفظ خاص ويرجع لينك مؤقت.",
    run: async (input, ctx) => {
      const client = clientFor(ctx);
      if (!client) return fail(NO_DRIVE, "not_connected");
      const fileId = String(input.file_id ?? "").trim();
      if (!fileId) return fail("محتاج معرّف الملف. دوّر عليه الأول بـ drive.search.", "no_file");
      const file = await driveFileMetadata(client, fileId);
      const download = await downloadDriveFile(client, file);
      if (!ctx.upload) {
        return fail("مفيش مكان خاص أحفظ فيه الملف دلوقتي، فمش هبعتلك لينك مش مضمون. جرّب تاني بعد شوية.", "no_storage");
      }
      const stored = await ctx.upload({ bytes: download.bytes, filename: download.filename, mime: download.mimeType });
      return {
        ok: true,
        text: `تم تنزيل «${download.filename}» (${Math.max(1, Math.round(download.bytes.byteLength / 1024))} كيلو).\n${stored.url}`,
        files: [{ name: download.filename, url: stored.url, mime: download.mimeType, bytes: download.bytes.byteLength }],
        data: { file_id: file.id, name: download.filename, mime_type: download.mimeType, path: stored.path },
      };
    },
  },
];
