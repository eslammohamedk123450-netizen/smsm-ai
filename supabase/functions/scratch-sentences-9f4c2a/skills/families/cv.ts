// CV family, ported from Studio's creative-docs function. Same three jobs, same rules
// (only what the user wrote, no invented employers or numbers). Files are built here with the
// ported Word/PDF builders instead of the Studio library.
import { str, fail, type SkillSpec, type SkillContext } from "../types.ts";
import { PDF_MIME, WORD_MIME, pdf, word } from "../lib/documents.ts";

const CV_RULES =
  "اكتب من بيانات المستخدم وحدها. لا تضف جهة عمل أو شهادة أو سنة أو رقماً أو مهارة لم يذكرها. " +
  "إن نقصت معلومة فاحذف سطرها ولا تكتب خانة فارغة ولا [ ]. " +
  "أعد السيرة كنص Markdown مبسط: عنوان الاسم، ثم سطر تواصل، ثم أقسام (الهدف، الخبرة، التعليم، المهارات) بعناوين ## ونقاط -.";

async function asFile(ctx: SkillContext, markdown: string, title: string, format: string) {
  if (!ctx.upload) throw new Error("skill_upload_unavailable");
  const wantsPdf = /pdf/i.test(format);
  const bytes = wantsPdf ? await pdf(title, markdown) : word(title, markdown);
  const ext = wantsPdf ? "pdf" : "docx";
  const name = `${title.replace(/[\\/:*?"<>|\n\r\t]/g, " ").trim().slice(0, 60) || "سيرة ذاتية"}.${ext}`;
  const file = await ctx.upload({ bytes, filename: name, mime: wantsPdf ? PDF_MIME : WORD_MIME });
  return { name, url: file.url, mime: wantsPdf ? PDF_MIME : WORD_MIME, bytes: bytes.length };
}

export const CV_SKILLS: SkillSpec[] = [
  {
    id: "cv.write",
    title: "كتابة سيرة ذاتية",
    family: "cv",
    description:
      "يكتب سيرة ذاتية جديدة من بيانات المستخدم (الاسم، الوظيفة، الخبرات، التعليم، المهارات، التواصل) ويحفظها ملف Word أو PDF برابط تحميل. لمن لا سيرة عنده.",
    runner: "llm",
    effect: "read",
    props: {
      details: str("كل ما ذكره المستخدم عن نفسه كما كتبه: الاسم الكامل، الوظيفة المستهدفة، الخبرات (الجهة والمدة والإنجازات)، التعليم، المهارات، وسيلة التواصل. لا تُكمل ما لم يذكره."),
      format: str('"pdf" فقط إن طلب المستخدم PDF صراحة، وإلا اتركه فارغاً (Word).'),
    },
    required: ["details"],
    priceKey: "cv_write",
    source: "supabase/functions/creative-docs/index.ts#cv_write",
    status: "ported",
    run: async (input, ctx) => {
      if (!ctx.llm) throw new Error("llm_unavailable");
      const details = String(input.details ?? "").trim();
      if (details.length < 20) return fail("البيانات قليلة جداً لبناء سيرة. اطلب من المستخدم بياناته.", "no_details");
      const markdown = await ctx.llm({
        messages: [
          { role: "system", content: `أنت كاتب سيرة ذاتية عربي محترف. ${CV_RULES}` },
          { role: "user", content: details },
        ],
        maxTokens: 1800,
        temperature: 0.2,
      });
      const file = await asFile(ctx, markdown, "سيرة ذاتية", String(input.format ?? ""));
      return { ok: true, text: `تمت كتابة السيرة وحفظها كملف. الرابط صالح لمدة ساعة.\n\n${markdown}`, files: [file] };
    },
  },
  {
    id: "cv.match",
    title: "مطابقة سيرة بإعلان",
    family: "cv",
    description:
      "يقارن سيرة ذاتية بإعلان وظيفة ويعطي عدد المتطلبات المطابقة من إجماليها، وما هو متوفر وما ينقص، وصياغات أقوى. نص في المحادثة بلا ملف.",
    runner: "llm",
    effect: "read",
    props: {
      cv: str("نص السيرة الذاتية"),
      job_ad: str("نص إعلان الوظيفة"),
    },
    required: ["cv", "job_ad"],
    priceKey: "cv_match",
    source: "supabase/functions/creative-docs/index.ts#cv_match",
    status: "ported",
    run: async (input, ctx) => {
      if (!ctx.llm) throw new Error("llm_unavailable");
      const cv = String(input.cv ?? "").trim();
      const ad = String(input.job_ad ?? "").trim();
      if (cv.length < 40 || ad.length < 40) return fail("أحتاج نص السيرة ونص الإعلان معاً.", "missing_pair");
      const answer = await ctx.llm({
        messages: [
          {
            role: "system",
            content:
              "أنت تقيّم توافق سيرة ذاتية مع إعلان وظيفة. اعدد متطلبات الإعلان صراحة، ثم لكل متطلب: موجود في السيرة / غير موجود. " +
              "ثم قل «المطابق: X من Y متطلباً». ثم أقوى ثلاث صياغات في السيرة يمكن تقويتها، وثلاثة نقص حقيقي. " +
              "لا تخترع خبرة ولا تعطِ درجة رقمية غير محسوبة من قائمتك. " + CV_RULES,
          },
          { role: "user", content: `السيرة:\n${cv}\n\n---\n\nالإعلان:\n${ad}` },
        ],
        maxTokens: 1400,
        temperature: 0.2,
      });
      return { ok: true, text: answer };
    },
  },
  {
    id: "cv.tailor",
    title: "ترتيب سيرة لإعلان",
    family: "cv",
    description:
      "يرتّب سيرة المستخدم الموجودة لإعلان وظيفة، من كلماته فقط، ويحفظها ملف Word أو PDF مع قائمة بما ينقص. لا يضيف شيئاً من الإعلان ولا يعد بدرجة ATS.",
    runner: "llm",
    effect: "read",
    props: {
      cv: str("نص السيرة الحالية"),
      job_ad: str("نص إعلان الوظيفة"),
      format: str('"pdf" فقط إن طلب المستخدم PDF صراحة، وإلا اتركه فارغاً (Word).'),
    },
    required: ["cv", "job_ad"],
    priceKey: "cv_tailor",
    source: "supabase/functions/creative-docs/index.ts#cv_tailor",
    status: "ported",
    run: async (input, ctx) => {
      if (!ctx.llm) throw new Error("llm_unavailable");
      const cv = String(input.cv ?? "").trim();
      const ad = String(input.job_ad ?? "").trim();
      if (cv.length < 40 || ad.length < 40) return fail("أحتاج نص السيرة ونص الإعلان معاً.", "missing_pair");
      const markdown = await ctx.llm({
        messages: [
          {
            role: "system",
            content:
              "رتّب السيرة نفسها بحيث تبرز ما يطلبه الإعلان من خبرة موجودة فيها فعلاً، بنفس الكلمات والحقائق. " +
              "لا تنقل أي مهارة أو أداة من الإعلان إلى السيرة إن لم تكن في السيرة. أضف في النهاية قسم «نواقص» بثلاث نقاط لما يطلبه الإعلان ولا يوجد في السيرة. " +
              CV_RULES,
          },
          { role: "user", content: `السيرة:\n${cv}\n\n---\n\nالإعلان:\n${ad}` },
        ],
        maxTokens: 1900,
        temperature: 0.2,
      });
      const file = await asFile(ctx, markdown, "سيرة معدلة", String(input.format ?? ""));
      return { ok: true, text: `تم ترتيب السيرة وحفظها كملف. الرابط صالح لمدة ساعة.\n\n${markdown}`, files: [file] };
    },
  },
];
