// Design and generation. Studio's infographic and logo tools were client-side renderers: the model
// wrote JSON or SVG and the browser drew it. Here the model call is kept and the drawing is done on
// the server (studio/design/*.ts), so each returns a real .svg file. The prompt writer is text and
// runs here.
//
// The website builder is the one skill in this family that changes something outside the app: it
// builds a page and puts it on a public address, so it is a `write` that previews and waits for the
// person's own yes. Studio served it behind a quoted price and a consent gate; the gate is kept and
// the price is not, because he does not want prices on screen. The build itself is one model call
// with no abort in the middle: nothing is written until a whole page comes back and passes the
// sanitiser, so a slow model produces nothing rather than half a page.
import { fail, type SkillSpec, str } from "../types.ts";
import {
  normalizeInfographic,
  renderInfographic,
} from "../studio/design/infographic.ts";
import { extractSvg, sanitizeSvg } from "../studio/design/logo.ts";
import { buildPageFromBrief, safeFileName } from "../studio/site/build.ts";
import { publishPage } from "../studio/site/publish.ts";

// The bucket's mime allow-list has no image/svg+xml, so a vector file travels as octet-stream with
// a .svg name. It downloads and opens in any editor or browser; it just does not preview inline.
const SVG_UPLOAD_MIME = "application/octet-stream";
const SVG_MIME = "image/svg+xml";

// The bucket's mime allow-list has no text/html either, so a page travels the same way: octet-stream
// with an .html name.
const HTML_UPLOAD_MIME = "application/octet-stream";
const HTML_MIME = "text/html";
const safeName = (
  s: string,
  fallback: string,
) => (s.replace(/[\\/:*?"<>|\n\r\t]/g, " ").trim().slice(0, 60) || fallback);

const INFOGRAPHIC_PROMPT = (text: string) =>
  "أنت مصمم إنفوجرافيك. حوّل طلب المستخدم التالي إلى JSON داخل كتلة ```json واحدة فقط وبلا أي شرح خارجها.\n" +
  "اختر الشكل الأنسب من هذه الأشكال الثلاثة:\n" +
  '1) رسم بياني: {"kind":"chart","title":"العنوان","chart":{"type":"bar","labels":["أ","ب"],"datasets":[{"label":"السلسلة","data":[1,2]}]}}\n' +
  "   والنوع type واحد من: bar أو line أو pie أو doughnut.\n" +
  '2) بطاقات أرقام: {"kind":"stats","title":"العنوان","items":[{"value":"95%","label":"الوصف","note":"توضيح اختياري"}]}\n' +
  '3) خطوات أو مراحل: {"kind":"steps","title":"العنوان","steps":[{"title":"المرحلة","text":"الوصف"}]}\n' +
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
    source:
      "supabase/functions/image-prompt/index.ts + services/tools/image-prompt.js",
    status: "ported",
    run: async (input, ctx) => {
      if (!ctx.llm) throw new Error("llm_unavailable");
      const text = String(input.text ?? "").trim();
      if (text.length < 5) {
        return fail("لا يوجد وصف لصياغة برومبت منه.", "no_description");
      }
      const style = String(input.style ?? "").trim();
      const answer = await ctx.llm({
        messages: [
          {
            role: "system",
            content:
              "أنت مصمم برومبتات صور. أعد: سطر «البرومبت (إنجليزي):» ثم برومبت واحد تفصيلي بالإنجليزية (موضوع، تكوين، إضاءة، كاميرا/عدسة، أسلوب، جودة)، ثم سطر «نسخة قصيرة:» ببرومبت من 15 كلمة، ثم «ملاحظات:» سطرين بالعربية. لا تضع تفاصيل لم يطلبها المستخدم.",
          },
          {
            role: "user",
            content: `${text}${style ? `\nالأسلوب: ${style}` : ""}`,
          },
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
    source:
      "services/tools/infographic.js (JSON contract and validator) + studio/design/infographic.ts (server renderer, written for this project)",
    status: "ported",
    run: async (input, ctx) => {
      if (!ctx.llm) throw new Error("llm_unavailable");
      if (!ctx.upload) throw new Error("skill_upload_unavailable");
      const text = String(input.text ?? "").trim();
      if (text.length < 8) {
        return fail(
          "لا توجد بيانات لرسمها. اطلب من المستخدم أرقامه أو مراحله.",
          "no_data",
        );
      }
      const reply = await ctx.llm({
        messages: [{ role: "user", content: INFOGRAPHIC_PROMPT(text) }],
        maxTokens: 900,
        temperature: 0.2,
      });
      let spec;
      try {
        spec = normalizeInfographic(jsonBlock(reply));
      } catch {
        return fail(
          "تعذر تحويل الطلب إلى إنفوجرافيك. اطلب من المستخدم بيانات أوضح (أرقام وعناوين).",
          "bad_data",
        );
      }
      const svg = renderInfographic(spec);
      const bytes = new TextEncoder().encode(svg);
      const name = `${safeName(spec.title, "إنفوجرافيك")}.svg`;
      const file = await ctx.upload({
        bytes,
        filename: name,
        mime: SVG_UPLOAD_MIME,
      });
      return {
        ok: true,
        text: `تم رسم الإنفوجرافيك «${spec.title || "بدون عنوان"}» (${
          spec.kind === "chart"
            ? "رسم بياني"
            : spec.kind === "stats"
            ? "بطاقات أرقام"
            : "خطوات"
        }). الرابط صالح لمدة ساعة.`,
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
    source:
      "services/tools/logo_svg.js (prompt) + studio/design/logo.ts (server-side sanitiser, written for this project)",
    status: "ported",
    run: async (input, ctx) => {
      if (!ctx.llm) throw new Error("llm_unavailable");
      if (!ctx.upload) throw new Error("skill_upload_unavailable");
      const text = String(input.text ?? "").trim();
      if (text.length < 3) {
        return fail(
          "لا يوجد وصف للشعار. اطلب من المستخدم اسم المشروع ومجاله.",
          "no_description",
        );
      }
      const reply = await ctx.llm({
        messages: [{ role: "user", content: LOGO_PROMPT(text) }],
        maxTokens: 2200,
        temperature: 0.6,
      });
      const svg = sanitizeSvg(extractSvg(reply) ? reply : "");
      if (!svg) {
        return fail(
          "لم يخرج من الموديل شعار صالح. أعد المحاولة بوصف أوضح.",
          "no_svg",
        );
      }
      const bytes = new TextEncoder().encode(svg);
      const name = `${
        safeName(text.split(/[\n.،,]/)[0] ?? "", "logo")
      }-شعار.svg`;
      const file = await ctx.upload({
        bytes,
        filename: name,
        mime: SVG_UPLOAD_MIME,
      });
      return {
        ok: true,
        text: "تم تصميم الشعار كملف SVG. الرابط صالح لمدة ساعة.",
        files: [{ name, url: file.url, mime: SVG_MIME, bytes: bytes.length }],
        data: { path: file.path },
      };
    },
  },
  {
    id: "design.website",
    title: "بناء موقع ونشره",
    family: "design",
    description:
      "يبني صفحة موقع كاملة من وصف المستخدم وينشرها على عنوان عام يفتحه أي حد، ويرجّع العنوان. بيقف على موافقة المستخدم الصريحة على المعاينة قبل التنفيذ.",
    runner: "docgen",
    effect: "write",
    tier: "approve",
    requiresApproval: true,
    props: {
      text: str(
        "وصف الموقع: اسمه، نشاطه، الأقسام المطلوبة، وأي معلومة حقيقية يريد ظهورها",
      ),
      audience: str("الجمهور المستهدف إن ذكره المستخدم"),
    },
    required: ["text"],
    priceKey: "website",
    source:
      "skills/studio/site/build.ts + skills/studio/site/publish.ts + supabase/functions/site-host (serves it)",
    status: "native",
    notes:
      "بناء صفحة واحدة بمكالمة واحدة، والصفحة بتتنقّى قبل النشر وبتتحفظ كملف في حساب المستخدم كمان، فإعادة النشر مش محتاجة بناء تاني. مفيش قطع للتنفيذ في نص الطريق: مفيش أي كتابة قبل ما الموديل يرجّع صفحة كاملة وتعدّي التنقية. لو العنوان العام مش متظبط على السيرفر، الصفحة بتتحفظ كملف والرد بيقول إنها لسه مش على الإنترنت.",
    run: async (input, ctx) => {
      if (!ctx.upload) throw new Error("skill_upload_unavailable");

      const brief = String(input.text ?? "").trim();
      if (brief.length < 10) {
        return fail(
          "مفيش وصف كافي للموقع. اطلب من المستخدم اسم الموقع ونشاطه والأقسام اللي عايزها.",
          "no_brief",
        );
      }

      const built = await buildPageFromBrief(
        brief,
        String(input.audience ?? "").trim(),
        ctx,
      );
      if (!built.ok) return fail(built.text, built.reason);

      const bytes = new TextEncoder().encode(built.html);
      const name = `${safeFileName(built.title, "page")}.html`;
      const file = await ctx.upload({
        bytes,
        filename: name,
        mime: HTML_UPLOAD_MIME,
      });

      const published = await publishPage(ctx, built.html, built.title);
      const lines: string[] = [];
      if (published.ok) {
        lines.push(`الصفحة بقت على الإنترنت: ${published.url}`);
        lines.push("أي حد عنده العنوان ده يقدر يفتحها.");
        lines.push("لو عايز تشيلها، قولّي «شيل الصفحة» وأنا أشيلها في أي وقت.");
      } else {
        lines.push(published.message);
        lines.push("الصفحة محفوظة كملف في حسابك، والرابط صالح لمدة ساعة.");
      }
      if (built.headings.length) {
        lines.push(`الأقسام: ${built.headings.join("، ")}.`);
      }
      if (built.removed.length) {
        lines.push(`شلت من الصفحة: ${[...new Set(built.removed)].join("، ")}.`);
      }

      return {
        ok: true,
        text: lines.join("\n"),
        files: [{
          name,
          url: published.ok ? String(published.url) : file.url,
          mime: HTML_MIME,
          bytes: bytes.length,
        }],
        data: {
          path: file.path,
          url: published.url ?? null,
          slug: published.slug ?? null,
          published: published.ok,
          title: built.title,
          sections: built.headings,
          removed: built.removed,
          bytes: bytes.length,
        },
      };
    },
  },
];

/** Nothing in this family is catalogued-but-unbuilt any more: the website builder has its own route. */
export const DESIGN_CATALOG_ONLY: SkillSpec[] = [];
