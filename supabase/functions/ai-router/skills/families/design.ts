// Design and generation. Two of Studio's design tools are client-side renderers (the browser drew
// the chart or the SVG) and the website builder is a 975-line staged pipeline with its own job
// table, so they are catalogued, not registered. The prompt writer is text and runs here.
import { str, fail, type SkillSpec } from "../types.ts";

export const DESIGN_SKILLS: SkillSpec[] = [
  {
    id: "design.image_prompt",
    title: "صياغة برومبت صورة",
    family: "design",
    description:
      "يصوغ برومبت احترافي لتوليد صورة (أو تعديلها) من وصف المستخدم، بالإنجليزية للصورة والعربية للشرح. استخدمها عندما يطلب المستخدم برومبت صورة أو وصفاً لتوليد صورة.",
    runner: "llm",
    effect: "read",
    props: {
      text: str("وصف المستخدم للصورة المطلوبة"),
      style: str("الأسلوب إن ذكره المستخدم: واقعي، سينمائي، رسم، 3D، أنمي"),
    },
    required: ["text"],
    priceKey: "image_prompt",
    source: "supabase/functions/image-prompt/index.ts + services/tools/image-prompt.js",
    status: "ported",
    run: async (input, ctx) => {
      if (!ctx.llm) throw new Error("llm_unavailable");
      const text = String(input.text ?? "").trim();
      if (text.length < 5) return fail("لا يوجد وصف لصياغة برومبت منه.", "no_description");
      const style = String(input.style ?? "").trim();
      const answer = await ctx.llm({
        messages: [
          {
            role: "system",
            content:
              "أنت مصمم برومبتات صور. أعد: سطر «البرومبت (إنجليزي):» ثم برومبت واحد تفصيلي بالإنجليزية (موضوع، تكوين، إضاءة، كاميرا/عدسة، أسلوب، جودة)، ثم سطر «نسخة قصيرة:» ببرومبت من 15 كلمة، ثم «ملاحظات:» سطرين بالعربية. لا تضع تفاصيل لم يطلبها المستخدم.",
          },
          { role: "user", content: `${text}${style ? `\nالأسلوب: ${style}` : ""}` },
        ],
        maxTokens: 700,
        temperature: 0.4,
      });
      return { ok: true, text: answer };
    },
  },
];

/** Catalogued but not registered: these need their client-side renderer or staged job ported. */
export const DESIGN_CATALOG_ONLY: SkillSpec[] = [
  {
    id: "design.infographic",
    title: "إنفوجرافيك",
    family: "design",
    description: "يرسم إنفوجرافيك من بيانات المستخدم.",
    runner: "job",
    effect: "read",
    props: { text: str("البيانات والموضوع") },
    required: ["text"],
    priceKey: "infographic",
    source: "services/tools/infographic.js (253 lines, browser renderer) + supabase/functions/agent/infographic path",
    status: "needs_adaptation",
    needs: ["the chart renderer that Studio ran in the browser (decorate()) ported to a server-side renderer"],
    notes: "The Studio tool returned JSON the page drew. There is no server renderer to copy.",
  },
  {
    id: "design.logo_svg",
    title: "لوجو SVG",
    family: "design",
    description: "يبني شعاراً بصيغة SVG.",
    runner: "job",
    effect: "read",
    props: { text: str("اسم العلامة والوصف") },
    required: ["text"],
    priceKey: "logo_svg",
    source: "services/tools/logo_svg.js (99 lines, browser renderer)",
    status: "needs_adaptation",
    needs: ["the SVG composer is client-side; a server version has to be written"],
  },
  {
    id: "design.website",
    title: "بناء موقع",
    family: "design",
    description: "يبني صفحة موقع من وصف المستخدم.",
    runner: "job",
    effect: "read",
    props: { text: str("وصف الموقع") },
    required: ["text"],
    priceKey: "website",
    source: "supabase/functions/site-builder/index.ts (975 lines) + agent/bridge.ts#build_website",
    status: "needs_adaptation",
    needs: ["site_builder_jobs table", "preview + publish storage paths", "the consent-and-price gate in bridge.ts"],
    notes: "Studio served this inside the chat with a quoted price, a consent gate and a 100s abort. Porting it without that gate would charge and publish unasked.",
  },
];
