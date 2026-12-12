// Design and generation. Studio's infographic and logo tools were client-side renderers: the model
// wrote JSON or SVG and the browser drew it. Here the model call is kept and the drawing is done on
// the server (studio/design/*.ts), so each returns a real .svg file. The website builder is a
// 975-line staged pipeline with its own job table and a consent-and-price gate, so it stays
// catalogued. The prompt writer is text and runs here.
import { str, fail, type SkillSpec } from "../types.ts";
import { normalizeInfographic, renderInfographic } from "../studio/design/infographic.ts";
import { extractSvg, sanitizeSvg } from "../studio/design/logo.ts";

// The bucket's mime allow-list has no image/svg+xml, so a vector file travels as octet-stream with
// a .svg name. It downloads and opens in any editor or browser; it just does not preview inline.
const SVG_UPLOAD_MIME = "application/octet-stream";
const SVG_MIME = "image/svg+xml";
const safeName = (s: string, fallback: string) => (s.replace(/[\\/:*?"<>|\n\r\t]/g, " ").trim().slice(0, 60) || fallback);



export const INFOGRAPHIC_PROMPT = (text: string) =>
  "أنت مصمم إنفوجرافيك. حوّل طلب المستخدم التالي إلى JSON داخل كتلة ```json واحدة فقط وبلا أي شرح خارجها.\n" +
  "اختر الشكل الأنسب من هذه الأشكال الثلاثة:\n" +
  '1) رسم بياني: {"kind":"chart","title":"العنوان","chart":{"type":"bar","labels":["أ","ب"],"datasets":[{"label":"السلسلة","data":[1,2]}]}}\n' +
  "   والنوع type واحد من: bar أو line أو pie أو doughnut.\n" +
  '2) بطاقات أرقام: {"kind":"stats","title":"العنوان","items":[{"value":"95%","label":"الوصف","note":"توضيح اختياري"}]}\n' +
  '3) خطوات أو مراحل: {"kind":"steps","title":"العنوان","steps":[{"title":"المرحلة","text":"الوصف"}]}\n' +
  "اختيار نوع الرسم: المقارنة بين فئات = أعمدة (bar). التغير مع الوقت = خط (line). " +
  "النصيب من الكل = pie أو doughnut فقط لو الأجزاء 5 أو أقل، وإلا أعمدة. " +
  "ترتيب الفروع أو الفئات = أعمدة مرتّبة من الأكبر للأصغر.\n" +
  "قواعد الرسم: محور بقيمة ووحدة مكتوبة (جنيه، %، عدد)، ولا تبدأ المحور من غير الصفر لو ده يوهم بفرق أكبر من الحقيقة، " +
  "ورسم واحد لسؤال واحد، ومن غير مؤثرات ثلاثية الأبعاد.\n" +
  "لو الطلب لوحة متابعة: من 3 إلى 6 بطاقات أرقام في الأعلى، كل رقم معه خط أساس يقارن بيه (الشهر اللي فات أو المستهدف)، " +
  "وتحتها رسم واحد لكل سؤال، والفلاتر فوق الرسوم مش جانبها.\n" +
  "القواعد: العربية الفصحى، من 3 إلى 6 عناصر، والأرقام من نص المستخدم فقط ولا تخترع أرقاماً غير موجودة.\n" +
  "طلب المستخدم:\n«" + text + "»";

const LOGO_PROMPT = (text: string) =>
  "أنت مصمم شعارات محترف. صمم شعاراً بصيغة SVG لوصف المستخدم التالي.\n" +
  "القواعد:\n" +
  "- أرجع كتلة كود واحدة فقط بالشكل ```svg ... ``` وبلا أي شرح خارجها.\n" +
  '- عنصر <svg> واحد مع viewBox="0 0 512 512"، تصميم مسطح عصري بألوان متناسقة، ويُسمح بالتدرجات.\n' +
  "- ممنوع تماماً: صور خارجية أو مضمّنة، روابط، خطوط خارجية، عناصر <script>.\n" +
  '- لو احتوى الشعار نصاً فاستخدم <text> مع font-family="sans-serif" وحجم كبير مقروء.\n' +
  "- الشعار يملأ الإطار مع هامش بسيط، وبلا خلفية بيضاء تغطي كل الإطار إلا لو طلب المستخدم ذلك.\n" +
  "وصف المستخدم:\n«" + text + "»";

function jsonBlock(reply: string): string {
  const m = reply.match(/```(?:json)?\s*\n?([\s\S]*?)```/i);
  if (m) return m[1].trim();
  const i = reply.indexOf("{"), j = reply.lastIndexOf("}");
  return i >= 0 && j > i ? reply.slice(i, j + 1) : "";
}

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
  {
    id: "design.infographic",
    title: "إنفوجرافيك",
    family: "design",
    description:
      "يرسم إنفوجرافيك أو رسماً بيانياً (أعمدة، خطوط، دائري، حلقي) أو بطاقات أرقام أو خطوات من بيانات المستخدم، ويعيد ملف SVG للتنزيل. استخدمها عندما يعطي المستخدم أرقاماً أو مراحل ويطلب رسماً أو إنفوجرافيك.",
    runner: "llm",
    effect: "read",
    props: { text: str("البيانات أو الفكرة كما كتبها المستخدم، بأرقامه هو") },
    required: ["text"],
    priceKey: "infographic",
    source: "services/tools/infographic.js (JSON contract and validator) + studio/design/infographic.ts (server renderer, written for this project)",
    status: "ported",
    run: async (input, ctx) => {
      if (!ctx.llm) throw new Error("llm_unavailable");
      if (!ctx.upload) throw new Error("skill_upload_unavailable");
      const text = String(input.text ?? "").trim();
      if (text.length < 8) return fail("لا توجد بيانات لرسمها. اطلب من المستخدم أرقامه أو مراحله.", "no_data");
      const reply = await ctx.llm({ messages: [{ role: "user", content: INFOGRAPHIC_PROMPT(text) }], maxTokens: 900, temperature: 0.2 });
      let spec;
      try {
        spec = normalizeInfographic(jsonBlock(reply));
      } catch {
        return fail("تعذر تحويل الطلب إلى إنفوجرافيك. اطلب من المستخدم بيانات أوضح (أرقام وعناوين).", "bad_data");
      }
      const svg = renderInfographic(spec);
      const bytes = new TextEncoder().encode(svg);
      const name = `${safeName(spec.title, "إنفوجرافيك")}.svg`;
      const file = await ctx.upload({ bytes, filename: name, mime: SVG_UPLOAD_MIME });
      return {
        ok: true,
        text: `تم رسم الإنفوجرافيك «${spec.title || "بدون عنوان"}» (${spec.kind === "chart" ? "رسم بياني" : spec.kind === "stats" ? "بطاقات أرقام" : "خطوات"}). الرابط صالح لمدة ساعة.`,
        files: [{ name, url: file.url, mime: SVG_MIME, bytes: bytes.length }],
        data: { path: file.path, kind: spec.kind },
      };
    },
  },
  {
    id: "design.logo_svg",
    title: "لوجو SVG",
    family: "design",
    description:
      "يصمم شعاراً بصيغة SVG من وصف المستخدم (اسم المشروع ومجاله وألوانه) ويعيد ملفاً قابلاً للتنزيل والتعديل. لا يولّد صوراً نقطية. استخدمها عندما يطلب المستخدم لوجو أو شعاراً.",
    runner: "llm",
    effect: "read",
    props: { text: str("اسم العلامة ووصفها وألوانها كما ذكرها المستخدم") },
    required: ["text"],
    priceKey: "logo_svg",
    source: "services/tools/logo_svg.js (prompt) + studio/design/logo.ts (server-side sanitiser, written for this project)",
    status: "ported",
    run: async (input, ctx) => {
      if (!ctx.llm) throw new Error("llm_unavailable");
      if (!ctx.upload) throw new Error("skill_upload_unavailable");
      const text = String(input.text ?? "").trim();
      if (text.length < 3) return fail("لا يوجد وصف للشعار. اطلب من المستخدم اسم المشروع ومجاله.", "no_description");
      const reply = await ctx.llm({ messages: [{ role: "user", content: LOGO_PROMPT(text) }], maxTokens: 2200, temperature: 0.6 });
      const svg = sanitizeSvg(extractSvg(reply) ? reply : "");
      if (!svg) return fail("لم يخرج من الموديل شعار صالح. أعد المحاولة بوصف أوضح.", "no_svg");
      const bytes = new TextEncoder().encode(svg);
      const name = `${safeName(text.split(/[\n.،,]/)[0] ?? "", "logo")}-شعار.svg`;
      const file = await ctx.upload({ bytes, filename: name, mime: SVG_UPLOAD_MIME });
      return {
        ok: true,
        text: "تم تصميم الشعار كملف SVG. الرابط صالح لمدة ساعة.",
        files: [{ name, url: file.url, mime: SVG_MIME, bytes: bytes.length }],
        data: { path: file.path },
      };
    },
  },
];

/** Catalogued but not registered: the website builder is a staged job behind a consent-and-price gate. */
export const DESIGN_CATALOG_ONLY: SkillSpec[] = [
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
