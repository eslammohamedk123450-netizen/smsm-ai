// Documents and files: Word, Excel, PowerPoint and PDF. Every one of them is pure code - the
// Studio builders, unchanged - so these skills produce a real file with no model call and no key.
// The file lands in this platform's private storage and comes back as a short-lived link.
import { arr, fail, str, type SkillResult, type SkillSpec } from "../types.ts";
import { EXCEL_MIME, PDF_MIME, SLIDES_MIME, WORD_MIME, excel, pdf, slides, word } from "../lib/documents.ts";
import { RenderError, renderFailureText, renderPdfEdit } from "../lib/render_client.ts";

async function store(
  ctx: Parameters<NonNullable<SkillSpec["run"]>>[1],
  bytes: Uint8Array,
  filename: string,
  mime: string,
): Promise<{ url: string; path: string }> {
  if (!ctx.upload) throw new Error("skill_upload_unavailable");
  return await ctx.upload({ bytes, filename, mime });
}

/** The renderer takes the file inline; it never fetches a URL of its own. */
function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

const KNOWN_EXTENSION = /\.(?:docx?|pdf|xlsx?|pptx?|txt|md|csv|rtf|odt)$/iu;
const cleanName = (title: string, ext: string) =>
  `${(title || "ملف")
    .replace(/[\\/:*?"<>|\n\r\t]/g, " ")
    .trim()
    // A title that already ends in an extension became «تقرير.pdf.pdf».
    .replace(KNOWN_EXTENSION, "")
    .slice(0, 80) || "ملف"}.${ext}`;

// ---------------------------------------------------------------------------------------------
// What may become a file
// ---------------------------------------------------------------------------------------------
//
// The builder is a tool the model calls, and a model that could not reach what the person named can
// pass its own refusal as the document text. That sentence was written into a real PDF, named after
// the file the person asked for, and delivered as their file. The rule is one line: a file is built
// from a document, never from an answer about the request. This is a check on the argument the model
// chose to pass - the result of its decision - not a guess about the person's sentence.
const NOT_A_DOCUMENT: RegExp[] = [
  /(?:مش|ما|مانيش)\s*(?:معايا|معي|عندي|قادر|قادرة|قدرت|قدرتش|هقدر|هأقدر)/u,
  /(?:لا\s*(?:أستطيع|استطيع|يمكنني|أملك|املك|أقدر|اقدر))/u,
  /(?:معنديش|مش\s*لاقي|مش\s*موجود)\s*(?:وصول|الملف|البيانات|الصلاحية)/u,
  /\b(?:i\s*(?:can'?t|cannot|am\s+unable|'m\s+unable|do\s+not\s+have\s+access)|unable\s+to|not\s+able\s+to)\b/iu,
  /\bas\s+an\s+ai\b/iu,
];
/**
 * True when this text opens as a refusal or an apology rather than as a document.
 *
 * Only the first line is read. A refusal is the opening of the answer, and a document can quote the
 * words «مش قادر» on a later line without being one.
 */
export function refusesToWrite(text: string): boolean {
  const firstLine = String(text ?? "").trim().split("\n")[0].trim().slice(0, 200);
  return NOT_A_DOCUMENT.some((pattern) => pattern.test(firstLine));
}

/**
 * Whether this text can be written as the document the person asked for.
 *
 * There is no floor. Not a heading, not a word count, not a length: length is not evidence of
 * intent. A person who asks for a file with three lines wants a file with three lines, and a guard
 * that refuses it has swapped a wrong answer for a missing one - the wrong way round. The only thing
 * this refuses is the one thing that is not a document at all: empty text, or a refusal.
 */
export function isDocumentText(text: string): boolean {
  const body = String(text ?? "").trim();
  if (!body) return false;
  return !refusesToWrite(body);
}

export const DOCUMENT_SKILLS: SkillSpec[] = [
  {
    id: "document.word",
    title: "مستند Word أو ملف نصي",
    family: "documents",
    description:
      "يبني ملفاً حقيقياً ويعيد رابط تحميل: مستند Word (.docx) بعنوان ونص منسق (Markdown مبسط: عناوين #، قوائم -، فقرات)، أو ملف نصي عادي (.txt) أو Markdown (.md) لما يطلب «ملف نصي». استخدمها عندما يطلب المستخدم مستنداً أو ملف Word أو تقريراً أو مذكرة أو ملف نصي كملف.",
    runner: "docgen",
    effect: "read",
    props: {
      title: str("عنوان الملف. سيبه فاضي وأنا أسميه «ملف»."),
      content: str("نص الملف كاملاً بصيغة Markdown مبسطة"),
      format: { type: "string", enum: ["docx", "txt", "md"], description: "نوع الملف: docx لمستند Word، txt لملف نصي عادي، md لملف Markdown. الافتراضي docx." },
      page_size: { type: "string", enum: ["a4", "letter"], description: "حجم الورق. الافتراضي a4." },
      orientation: { type: "string", enum: ["portrait", "landscape"], description: "اتجاه الصفحة. الافتراضي portrait." },
      toc: { type: "boolean", description: "أضف فهرس محتويات حقيقياً يملأه Word من العناوين." },
    },
    // The content is the only thing this skill cannot invent. The title has a default, so a request
    // that names the file's subject and no name still produces a file instead of a question: on
    // 14 Dec «اعمل ملف نصي فيه 3 سطور» came back as «عايز الملف النصي يكون إيه بالظبط؟».
    required: ["content"],
    priceKey: "word",
    source: "supabase/functions/agent/docx.ts#buildDocx + services/tools/word.js",
    status: "ported",
    run: async (input, ctx) => {
      const title = String(input.title ?? "").trim();
      const content = String(input.content ?? "");
      if (!content.trim()) return fail("لا يوجد نص لبناء المستند. اطلب النص من المستخدم.", "no_content");
      // What the model passed is an answer about the request, not the document: nothing is built.
      if (!isDocumentText(content)) return fail("اللي اتبعت نصه رد على الطلب مش مستند، فمفيش ملف اتعمل. اكتب نص المستند نفسه الأول.", "not_a_document");
      const format = input.format === "txt" || input.format === "md" ? input.format : "docx";
      if (format !== "docx") {
        const ext = format === "md" ? "md" : "txt";
        const mime = format === "md" ? "text/markdown; charset=utf-8" : "text/plain; charset=utf-8";
        const body = `${content.replace(/\r\n/g, "\n").trim()}\n`;
        const bytes = new TextEncoder().encode(body);
        const name = cleanName(title, ext);
        const file = await store(ctx, bytes, name, mime);
        const lines = body.trim().split("\n").length;
        const result: SkillResult = {
          ok: true,
          text: `تم إنشاء ${ext === "md" ? "ملف Markdown" : "ملف نصي"} باسم «${name}» (${lines} سطر).`,
          files: [{ name, url: file.url, mime, bytes: bytes.length }],
          data: { path: file.path, format: ext },
        };
        return result;
      }
      const bytes = word(title || "مستند", content, {
        pageSize: input.page_size === "letter" ? "letter" : "a4",
        orientation: input.orientation === "landscape" ? "landscape" : "portrait",
        toc: input.toc === true,
      });
      const file = await store(ctx, bytes, cleanName(title, "docx"), WORD_MIME);
      const result: SkillResult = {
        ok: true,
        text: `تم إنشاء مستند Word بعنوان «${title || "مستند"}» (${Math.round(bytes.length / 1024)} كيلوبايت).`,
        files: [{ name: cleanName(title, "docx"), url: file.url, mime: WORD_MIME, bytes: bytes.length }],
        data: { path: file.path },
      };
      return result;
    },
  },
  {
    id: "document.excel",
    title: "جدول Excel",
    family: "documents",
    description:
      "يبني ملف Excel (.xlsx) من ورقة أو أكثر، كل ورقة صفوف من الخلايا، ويعيد رابط تحميل. استخدمها عندما يطلب المستخدم جدولاً أو شيت أو ملف Excel.",
    runner: "docgen",
    effect: "read",
    props: {
      sheets: arr("ورقة أو أكثر: اسم الورقة وصفوفها. الصف الأول يُنسَّق كعنوان.", {
        type: "object",
        required: ["name", "rows"],
        properties: {
          name: str("اسم الورقة"),
          rows: arr("صفوف الخلايا، كل صف مصفوفة نصوص أو أرقام. خلية تبدأ بـ = تُكتب معادلة حقيقية", { type: "string" }),
          widths: arr("عرض الأعمدة بالنقاط، عمود لكل رقم", { type: "number" }),
          freeze_header: { type: "boolean", description: "ثبّت صف العنوان في الأعلى عند التمرير." },
        },
      }),
    },
    required: ["sheets"],
    priceKey: "excel",
    source: "supabase/functions/research/xlsx.ts#buildXlsx + services/tools/excel.js",
    status: "ported",
    run: async (input, ctx) => {
      const raw = Array.isArray(input.sheets) ? input.sheets : [];
      const sheets = raw
        .map((sheet: any, index: number) => ({
          name: String(sheet?.name ?? `ورقة ${index + 1}`),
          rows: (Array.isArray(sheet?.rows) ? sheet.rows : []).map((row: any) =>
            (Array.isArray(row) ? row : [row]).map((cell: any) =>
              typeof cell === "number" && Number.isFinite(cell) ? cell : String(cell ?? ""),
            ),
          ),
          rtl: true,
          widths: Array.isArray(sheet?.widths)
            ? sheet.widths.map((value: any) => Number(value)).filter((value: number) => Number.isFinite(value) && value > 0).slice(0, 60)
            : undefined,
          freeze: sheet?.freeze_header === true ? 1 : 0,
        }))
        .filter((sheet) => sheet.rows.length > 0);
      if (sheets.length === 0) return fail("لا توجد صفوف لبناء الجدول. اطلب البيانات من المستخدم.", "no_rows");
      const bytes = excel(sheets);
      const name = cleanName(sheets[0].name, "xlsx");
      const file = await store(ctx, bytes, name, EXCEL_MIME);
      return {
        ok: true,
        text: `تم إنشاء ملف Excel فيه ${sheets.length} ورقة (${Math.round(bytes.length / 1024)} كيلوبايت).`,
        files: [{ name, url: file.url, mime: EXCEL_MIME, bytes: bytes.length }],
        data: { path: file.path, sheets: sheets.map((s) => s.name) },
      };
    },
  },
  {
    id: "document.presentation",
    title: "عرض تقديمي",
    family: "documents",
    description:
      "يبني عرضاً تقديمياً حقيقياً (.pptx) بشرائح بتصميم عربي من اليمين لليسار ويعيد رابط تحميل. استخدمها عندما يطلب المستخدم عرضاً أو بريزنتيشن أو شرائح.",
    runner: "docgen",
    effect: "read",
    props: {
      title: str("عنوان العرض"),
      subtitle: str("سطر تعريفي تحت العنوان"),
      slides: arr("الشرائح بالترتيب. كل شريحة عنوان ونقاط (نقطتان على الأقل تظهران كبطاقات).", {
        type: "object",
        required: ["title"],
        properties: {
          title: str("عنوان الشريحة"),
          bullets: arr("نقاط الشريحة، كل نقطة سطر", { type: "string" }),
        },
      }),
    },
    required: ["title", "slides"],
    priceKey: "presentation",
    source: "supabase/functions/documents/deck.ts#buildRichPptx + services/tools/presentation.js",
    status: "ported",
    run: async (input, ctx) => {
      const title = String(input.title ?? "").trim();
      const raw = Array.isArray(input.slides) ? input.slides : [];
      if (!title || raw.length === 0) return fail("لا يوجد عنوان أو شرائح لبناء العرض.", "no_slides");
      const bytes = slides({
        title,
        subtitle: input.subtitle ? String(input.subtitle) : undefined,
        slides: raw.map((slide: any) => ({
          title: String(slide?.title ?? ""),
          bullets: Array.isArray(slide?.bullets) ? slide.bullets.map((b: any) => String(b)) : [],
        })),
      });
      const name = cleanName(title, "pptx");
      const file = await store(ctx, bytes, name, SLIDES_MIME);
      return {
        ok: true,
        text: `تم إنشاء عرض تقديمي بعنوان «${title}» (${Math.round(bytes.length / 1024)} كيلوبايت).`,
        files: [{ name, url: file.url, mime: SLIDES_MIME, bytes: bytes.length }],
        data: { path: file.path },
      };
    },
  },
  {
    id: "document.pdf",
    title: "ملف PDF",
    family: "documents",
    description:
      "يبني ملف PDF عربياً بخط مضمّن، بعنوان ونص، وفهرس محتويات اختياري، ويعيد رابط تحميل. استخدمها عندما يطلب المستخدم PDF أو ملفاً للطباعة.",
    runner: "docgen",
    effect: "read",
    props: {
      title: str("عنوان الملف"),
      content: str("نص الملف كاملاً بصيغة Markdown مبسطة"),
      toc: { type: "boolean", description: "أضف صفحة فهرس محتويات إن كان النص فيه عناوين." },
    },
    required: ["title", "content"],
    priceKey: "pdf",
    source: "supabase/functions/documents/pdf.ts#buildPdf + services/tools/pdf.js",
    status: "ported",
    needs: ["network:fonts (Amiri/Naskh fetched from google/fonts at first use)"],
    run: async (input, ctx) => {
      const title = String(input.title ?? "").trim();
      const content = String(input.content ?? "");
      if (!content.trim()) return fail("لا يوجد نص لبناء الملف. اطلب النص من المستخدم.", "no_content");
      if (!isDocumentText(content)) return fail("اللي اتبعت نصه رد على الطلب مش مستند، فمفيش ملف اتعمل. اكتب نص المستند نفسه الأول.", "not_a_document");
      let bytes: Uint8Array;
      try {
        bytes = await pdf(title || "ملف", content, { toc: input.toc === true, fetch: ctx.httpFetch });
      } catch (error) {
        // The renderer is a function of its own now, so it can be unreachable, slow, or refusing.
        // Every one of those ends as a sentence in the turn rather than a tool call that never returns.
        const reason = error instanceof RenderError ? error.reason : "failed";
        return fail(renderFailureText(reason), `render_${reason}`);
      }
      const name = cleanName(title, "pdf");
      const file = await store(ctx, bytes, name, PDF_MIME);
      return {
        ok: true,
        text: `تم إنشاء ملف PDF بعنوان «${title || "ملف"}» (${Math.round(bytes.length / 1024)} كيلوبايت).`,
        files: [{ name, url: file.url, mime: PDF_MIME, bytes: bytes.length }],
        data: { path: file.path },
      };
    },
  },
  {
    // Ported from the upstream `pdf` skill. Only what this runtime can actually do came across:
    // merge, rotate, and reading the metadata. The rest of that skill needs Python, poppler and
    // tesseract, so it was reported as out of reach rather than pretended.
    id: "document.pdf_edit",
    title: "تعديل PDF",
    family: "documents",
    description:
      "يعدّل ملفات PDF جاهزة: يدمج عدة ملفات في ملف واحد، أو يدوّر صفحات ملف، أو يقرأ عدد صفحاته وعنوانه. استخدمها عندما يعطيك المستخدم رابط PDF ويطلب دمجاً أو تدويراً أو معلومات عنه. لا تنشئ ملفاً جديداً من نص - لده استخدم document.pdf.",
    runner: "docgen",
    effect: "read",
    props: {
      action: {
        type: "string",
        enum: ["merge", "rotate", "metadata"],
        description: "merge لدمج ملفين أو أكثر، rotate لتدوير صفحات ملف، metadata لقراءة معلوماته.",
      },
      urls: arr("روابط ملفات PDF (ملفان أو أكثر للدمج)"),
      url: str("رابط ملف PDF واحد للتدوير أو قراءة المعلومات"),
      degrees: { type: "number", description: "زاوية التدوير: 90 أو 180 أو 270." },
    },
    required: ["action"],
    priceKey: "pdf",
    source: "anthropics/skills pdf/SKILL.md (merge, rotate, metadata) + pdf-lib",
    status: "ported",
    needs: ["npm:pdf-lib (already used by the PDF writer)"],
    run: async (input, ctx) => {
      const action = String(input.action ?? "").trim();
      const single = String(input.url ?? "").trim();
      const many = Array.isArray(input.urls) ? input.urls.map((value) => String(value ?? "").trim()).filter(Boolean) : [];
      const fetchBytes = async (target: string): Promise<Uint8Array> => {
        let parsed: URL;
        try {
          parsed = new URL(target);
        } catch {
          throw new Error("pdf_url_invalid");
        }
        if (parsed.protocol !== "https:") throw new Error("pdf_url_not_https");
        const response = await fetch(parsed.toString(), { redirect: "follow" });
        if (!response.ok) throw new Error(`pdf_fetch_${response.status}`);
        // The url was checked before the call, so the redirect target is checked after it: an https
        // link that bounces to plain http is not a file we fetch.
        if (response.url && !response.url.startsWith("https://")) throw new Error("pdf_url_not_https");
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.length > 25 * 1024 * 1024) throw new Error("pdf_too_large");
        return bytes;
      };
      try {
        if (action === "merge") {
          if (many.length < 2) return fail("الدمج محتاج رابطين على الأقل لملفات PDF.", "need_two_urls");
          const sources: Uint8Array[] = [];
          for (const target of many) sources.push(await fetchBytes(target));
          const merged = await renderPdfEdit(
            { action: "merge", sources: sources.map(toBase64) },
            { fetch: ctx.httpFetch },
          );
          const bytes = merged.bytes;
          if (!bytes || bytes.length === 0) throw new RenderError("failed", 0, "empty_merge");
          const name = cleanName("ملف مدمج", "pdf");
          const file = await store(ctx, bytes, name, PDF_MIME);
          return {
            ok: true,
            text: `تم دمج ${sources.length} ملفات في ملف واحد (${Math.round(bytes.length / 1024)} كيلوبايت).`,
            files: [{ name, url: file.url, mime: PDF_MIME, bytes: bytes.length }],
            data: { path: file.path, pages_from: sources.length },
          };
        }
        if (action === "rotate") {
          if (!single) return fail("التدوير محتاج رابط ملف PDF واحد.", "need_url");
          const degrees = Number(input.degrees ?? 90);
          const rotated = await renderPdfEdit(
            { action: "rotate", source: toBase64(await fetchBytes(single)), degrees },
            { fetch: ctx.httpFetch },
          );
          const bytes = rotated.bytes;
          if (!bytes || bytes.length === 0) throw new RenderError("failed", 0, "empty_rotate");
          const name = cleanName("ملف مدوّر", "pdf");
          const file = await store(ctx, bytes, name, PDF_MIME);
          return {
            ok: true,
            text: `تم تدوير صفحات الملف ${Number.isFinite(degrees) ? Math.round(degrees / 90) * 90 : 90} درجة.`,
            files: [{ name, url: file.url, mime: PDF_MIME, bytes: bytes.length }],
            data: { path: file.path },
          };
        }
        if (action === "metadata") {
          if (!single) return fail("قراءة المعلومات محتاجة رابط ملف PDF واحد.", "need_url");
          const read = await renderPdfEdit(
            { action: "metadata", source: toBase64(await fetchBytes(single)) },
            { fetch: ctx.httpFetch },
          );
          const info = (read.json ?? {}) as { pages?: number; title?: string; author?: string };
          const lines = [`عدد الصفحات: ${info.pages}`];
          lines.push(info.title ? `العنوان: ${info.title}` : "العنوان: غير مذكور في الملف");
          if (info.author) lines.push(`المؤلف: ${info.author}`);
          return { ok: true, text: lines.join("\n"), data: info };
        }
        return fail("حدّد العملية: merge أو rotate أو metadata.", "unknown_action");
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        if (reason === "pdf_too_large") return fail("الملف أكبر من الحد المسموح (25 ميجابايت).", reason);
        if (reason.startsWith("pdf_fetch_")) return fail("مش قدرت أحمّل ملف PDF من الرابط ده.", reason);
        if (reason === "pdf_url_not_https") return fail("الرابط لازم يكون https.", reason);
        if (reason === "pdf_url_invalid") return fail("الرابط مش صحيح.", reason);
        if (error instanceof RenderError) return fail(renderFailureText(error.reason), `render_${error.reason}`);
        return fail("تعذّر تنفيذ العملية على الملف. تأكد إنه PDF سليم.", reason);
      }
    },
  },
];
