// The site family: one page, built from a brief, and nothing else touched.
//
// This is the family's own allowlist. What it may do, what it may put in a page, and how far a call
// goes are decided here and nowhere else: the loop reads the declaration and applies it, and it
// never widens it. Building a page produces a file for the person who asked, so it is a `read`:
// nothing outside the app changes. Putting a page on a public address is a different act, and this
// family hands that back until there is a reviewed route for it.
//
// The page a model writes is not trusted. It goes through the family's own sanitiser
// (studio/site/sanitise.ts) before it is stored, and a page that cannot be cleaned is refused
// rather than shipped half-clean.
import { str, fail, type SkillSpec } from "../types.ts";
import { extractHtml, pageSummary, sanitisePage } from "../studio/site/sanitise.ts";

// The bucket's mime allow-list has no text/html, so the page travels as octet-stream with an .html
// name. It downloads and opens in any browser; it just does not preview inline.
const HTML_UPLOAD_MIME = "application/octet-stream";
const HTML_MIME = "text/html";

/** One page in one completion. A site is several pages, and each is its own call. */
const PAGE_MAX_TOKENS = 2600;

const safeName = (value: string, fallback: string) =>
  value.replace(/[\\/:*?"<>|\n\r\t]/g, " ").trim().slice(0, 60) || fallback;

const PAGE_PROMPT = [
  "You build one web page from a brief. Return one complete HTML document inside a single ```html",
  "block, with no explanation outside it.",
  "",
  "Hard rules, and the page is refused if any is broken:",
  "- No <script>, no event handlers (onclick and the like), no javascript: urls.",
  "- No external anything: no <link>, no remote fonts, no remote images, no iframes, no forms.",
  "  Style with one <style> block in the head. Decorate with inline <svg> if a shape helps.",
  "- Mobile first: the page must read well at 360px wide. No fixed pixel widths on containers.",
  "- Semantic sections with a real <h1> and <h2>s, and a <title> that names the page.",
  "- Arabic pages are RTL. Write the copy in the language of the brief.",
  "",
  "What you may say:",
  "- Only facts the brief gives. Never invent a phone number, an address, a price, a discount, a",
  "  date, a testimonial, a client name or a link. If the brief has no contact details, the page has",
  "  no contact section.",
  "- No bracketed placeholders and no lorem ipsum. If something is missing, leave it out.",
].join("\n");

export const SITE_SKILLS: SkillSpec[] = [
  {
    id: "site.build_page",
    title: "بناء صفحة موقع",
    family: "site",
    description:
      "يبني صفحة موقع كاملة (HTML وCSS في ملف واحد) من وصف المستخدم، ويعيدها كملف قابل للتنزيل والفتح في أي متصفح. استخدمها عندما يطلب المستخدم موقعاً أو صفحة هبوط أو صفحة تعريفية. لا تنشر الصفحة على الإنترنت.",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {
      text: str("وصف الموقع: اسمه، نشاطه، الأقسام المطلوبة، وأي معلومة حقيقية يريد ظهورها"),
      audience: str("الجمهور المستهدف إن ذكره المستخدم"),
    },
    required: ["text"],
    priceKey: "website",
    source: "supabase/functions/ai-router/skills/families/site.ts (new) + studio/site/sanitise.ts (new)",
    status: "ported",
    run: async (input, ctx) => {
      if (!ctx.llm) throw new Error("llm_unavailable");
      if (!ctx.upload) throw new Error("skill_upload_unavailable");

      const brief = String(input.text ?? "").trim();
      if (brief.length < 10) {
        return fail("مفيش وصف كافي للموقع. اطلب من المستخدم اسم الموقع ونشاطه والأقسام اللي عايزها.", "no_brief");
      }
      const audience = String(input.audience ?? "").trim();

      const reply = await ctx.llm({
        messages: [
          { role: "system", content: PAGE_PROMPT },
          { role: "user", content: audience ? `${brief}\n\nالجمهور: ${audience}` : brief.slice(0, 6000) },
        ],
        maxTokens: PAGE_MAX_TOKENS,
        temperature: 0.4,
      });

      const html = extractHtml(reply);
      if (!html) {
        return fail("الموديل مردّش بصفحة HTML كاملة، فما اتحفظش أي ملف. جرّب وصف أوضح للموقع.", "no_page");
      }
      const page = sanitisePage(html);
      if (!page.ok) return fail(page.text, page.reason);

      const summary = pageSummary(page.html);
      const bytes = new TextEncoder().encode(page.html);
      const name = `${safeName(summary.title, "page")}.html`;
      const file = await ctx.upload({ bytes, filename: name, mime: HTML_UPLOAD_MIME });

      // What was taken out is said out loud, because a page that quietly lost a section is a page
      // the person will find broken later.
      const taken = page.removed.filter((item) => !item.startsWith("added "));
      const lines = ["الصفحة جاهزة كملف HTML يفتح في أي متصفح. الرابط صالح لمدة ساعة."];
      if (summary.headings.length) lines.push(`الأقسام: ${summary.headings.join("، ")}.`);
      if (taken.length) lines.push(`شلت من الصفحة: ${[...new Set(taken)].join("، ")}.`);

      return {
        ok: true,
        text: lines.join("\n"),
        files: [{ name, url: file.url, mime: HTML_MIME, bytes: bytes.length }],
        data: { path: file.path, title: summary.title, sections: summary.headings, removed: taken, bytes: bytes.length },
      };
    },
  },
];

/**
 * Catalogued, not registered. Publishing is the act that changes something outside the app: it puts
 * a page on an address other people can reach. This family will not fake it, and the loop must not
 * reach it, so it is declared `hand_back` and kept out of the live surface until there is a reviewed
 * route with a public path, a domain and a confirmation that names the address.
 */
export const SITE_CATALOG_ONLY: SkillSpec[] = [
  {
    id: "site.publish",
    title: "نشر موقع على الإنترنت",
    family: "site",
    description: "ينشر صفحة موقع على عنوان عام يقدر أي حد يفتحه.",
    runner: "job",
    effect: "write",
    tier: "hand_back",
    props: { path: str("مسار الصفحة اللي اتبنت"), address: str("العنوان المطلوب") },
    required: ["path", "address"],
    priceKey: "website_publish",
    source: "not built: needs a public storage path, a domain and a confirmation naming the address",
    status: "needs_adaptation",
    needs: ["public bucket path for published pages", "domain or subdomain mapping", "an approval that names the exact address"],
    notes:
      "Studio's site builder published behind a consent-and-price gate. The storage this platform hands a skill is private and signed for an hour, so publishing is not a smaller version of building: it is a different act with its own surface.",
  },
];
