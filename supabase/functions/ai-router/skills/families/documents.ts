// Documents and files: Word, Excel, PowerPoint and PDF. Every one of them is pure code - the
// Studio builders, unchanged - so these skills produce a real file with no model call and no key.
// The file lands in this platform's private storage and comes back as a short-lived link.
import { arr, fail, str, type SkillResult, type SkillSpec } from "../types.ts";
import { EXCEL_MIME, PDF_MIME, SLIDES_MIME, WORD_MIME, excel, pdf, slides, word } from "../lib/documents.ts";

async function store(
  ctx: Parameters<NonNullable<SkillSpec["run"]>>[1],
  bytes: Uint8Array,
  filename: string,
  mime: string,
): Promise<{ url: string; path: string }> {
  if (!ctx.upload) throw new Error("skill_upload_unavailable");
  return await ctx.upload({ bytes, filename, mime });
}

const cleanName = (title: string, ext: string) =>
  `${(title || "ملف").replace(/[\\/:*?"<>|\n\r\t]/g, " ").trim().slice(0, 80) || "ملف"}.${ext}`;

export const DOCUMENT_SKILLS: SkillSpec[] = [
  {
    id: "document.word",
    title: "مستند Word",
    family: "documents",
    description:
      "يبني ملف Word (.docx) حقيقياً بعنوان ونص منسق (Markdown مبسط: عناوين #، قوائم -، فقرات) ويعيد رابط تحميل. استخدمها عندما يطلب المستخدم مستنداً أو ملف Word أو تقريراً أو مذكرة كملف.",
    runner: "docgen",
    effect: "read",
    props: {
      title: str("عنوان المستند"),
      content: str("نص المستند كاملاً بصيغة Markdown مبسطة"),
    },
    required: ["title", "content"],
    priceKey: "word",
    source: "supabase/functions/agent/docx.ts#buildDocx + services/tools/word.js",
    status: "ported",
    run: async (input, ctx) => {
      const title = String(input.title ?? "").trim();
      const content = String(input.content ?? "");
      if (!content.trim()) return fail("لا يوجد نص لبناء المستند. اطلب النص من المستخدم.", "no_content");
      const bytes = word(title || "مستند", content);
      const file = await store(ctx, bytes, cleanName(title, "docx"), WORD_MIME);
      const result: SkillResult = {
        ok: true,
        text: `تم إنشاء مستند Word بعنوان «${title || "مستند"}» (${Math.round(bytes.length / 1024)} كيلوبايت). الرابط صالح لمدة ساعة.`,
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
          rows: arr("صفوف الخلايا، كل صف مصفوفة نصوص أو أرقام", { type: "string" }),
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
        }))
        .filter((sheet) => sheet.rows.length > 0);
      if (sheets.length === 0) return fail("لا توجد صفوف لبناء الجدول. اطلب البيانات من المستخدم.", "no_rows");
      const bytes = excel(sheets);
      const name = cleanName(sheets[0].name, "xlsx");
      const file = await store(ctx, bytes, name, EXCEL_MIME);
      return {
        ok: true,
        text: `تم إنشاء ملف Excel فيه ${sheets.length} ورقة (${Math.round(bytes.length / 1024)} كيلوبايت). الرابط صالح لمدة ساعة.`,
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
        text: `تم إنشاء عرض تقديمي بعنوان «${title}» (${Math.round(bytes.length / 1024)} كيلوبايت). الرابط صالح لمدة ساعة.`,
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
      const bytes = await pdf(title || "ملف", content, { toc: input.toc === true });
      const name = cleanName(title, "pdf");
      const file = await store(ctx, bytes, name, PDF_MIME);
      return {
        ok: true,
        text: `تم إنشاء ملف PDF بعنوان «${title || "ملف"}» (${Math.round(bytes.length / 1024)} كيلوبايت). الرابط صالح لمدة ساعة.`,
        files: [{ name, url: file.url, mime: PDF_MIME, bytes: bytes.length }],
        data: { path: file.path },
      };
    },
  },
];
