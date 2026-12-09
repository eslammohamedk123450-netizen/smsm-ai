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

/**
 * A site is a small number of pages, each self-contained. No shared stylesheet file and no build
 * step: every page has to stand on its own when it is moved, downloaded or handed to someone, and a
 * page that depends on a second artifact breaks the moment it travels.
 */
export const SITE_LIMITS = { pages: 4, css: 20_000 } as const;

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

const SITE_PLAN_PROMPT = [
  "You plan a small site from a brief. Return one JSON object and nothing else:",
  '{"title": "the site name", "css": "one shared stylesheet, plain CSS", "pages": [',
  '  {"slug": "index", "title": "the page title", "outline": "what this page says, in one line"}]}',
  "",
  "Rules:",
  `- At most ${SITE_LIMITS.pages} pages, the first is the home page with slug "index".`,
  "- One stylesheet for all pages: mobile first, readable at 360px, no fixed container widths.",
  "- Plain CSS only. No @import, no url(), no external fonts. System font stacks only.",
  "- Only facts the brief gives. No invented phone numbers, prices, addresses, dates or links.",
].join("\n");

const PAGE_BODY_PROMPT = [
  "You write the body of one web page for a site whose stylesheet is already written and is not",
  "yours to change. Return the page's markup inside one ```html block and nothing outside it.",
  "",
  "Rules:",
  "- Body content only: no <html>, <head>, <style>, <script>, no event handlers, no forms.",
  "- Semantic sections, one <h1>, then <h2>s. Use the stylesheet's own class names where it has them.",
  "- Only facts the brief gives. No invented phone numbers, prices, addresses, dates or links, and no",
  "  bracketed placeholders.",
].join("\n");

/** A whole document, assembled here so every page in a site carries the same stylesheet. */
function assemblePage(title: string, css: string, body: string): string {
  return [
    "<!DOCTYPE html>",
    `<html><head><meta charset="utf-8"><title>${title.replace(/[<>]/g, "")}</title>`,
    `<style>${css}</style></head>`,
    `<body>${body}</body></html>`,
  ].join("\n");
}

function slugOf(value: unknown, fallback: string): string {
  const slug = String(value ?? "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return slug || fallback;
}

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
  {
    id: "site.build_site",
    title: "بناء موقع من كذا صفحة",
    family: "site",
    description:
      "يبني موقعاً من عدة صفحات من وصف المستخدم: يكتب ستايل واحد، وكل صفحة ملف HTML مستقل فيه نفس الستايل. استخدمها عندما يطلب المستخدم موقعاً بأكثر من قسم أو أكثر من صفحة. لا ينشر الموقع على الإنترنت.",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {
      text: str("وصف الموقع: اسمه، نشاطه، الصفحات أو الأقسام المطلوبة، وأي معلومة حقيقية يريد ظهورها"),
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
        return fail("مفيش وصف كافي للموقع. اطلب من المستخدم اسم الموقع ونشاطه والصفحات اللي عايزها.", "no_brief");
      }
      const audience = String(input.audience ?? "").trim();
      const context = audience ? `${brief}\n\nالجمهور: ${audience}` : brief.slice(0, 6000);

      // One plan for the whole site: the name, one stylesheet, and the pages in order.
      const planned = await ctx.llm({
        messages: [{ role: "system", content: SITE_PLAN_PROMPT }, { role: "user", content: context }],
        maxTokens: 900,
        temperature: 0.4,
        json: true,
      });
      const plan = planOf(planned);
      if (!plan) {
        return fail("مش قادر أخطط للموقع من الوصف ده، فما اتعملش أي ملف. جرّب وصف أوضح.", "no_plan");
      }

      const pages: Array<Record<string, unknown>> = [];
      const files: Array<{ name: string; url: string; mime: string; bytes: number }> = [];
      const taken = new Set<string>();

      for (const page of plan.pages) {
        const reply = await ctx.llm({
          messages: [
            { role: "system", content: PAGE_BODY_PROMPT },
            {
              role: "user",
              content: [
                `الموقع: ${plan.title}`,
                `الصفحة: ${page.title} (${page.slug})`,
                `المطلوب فيها: ${page.outline}`,
                `الستايل المستخدم (متغيّرش فيه، اكتب ماركب يناسبه):\n${plan.css.slice(0, 4000)}`,
                "",
                context,
              ].join("\n"),
            },
          ],
          maxTokens: PAGE_MAX_TOKENS,
          temperature: 0.4,
        });

        const body = extractHtml(reply);
        const cleaned = body ? sanitisePage(assemblePage(page.title, plan.css, body)) : null;
        if (!cleaned || !cleaned.ok) {
          // One page failing does not throw away the pages that worked; it is named in the answer.
          pages.push({ slug: page.slug, ok: false, reason: cleaned && !cleaned.ok ? cleaned.reason : "no_page" });
          continue;
        }
        for (const item of cleaned.removed) if (!item.startsWith("added ")) taken.add(item);

        const bytes = new TextEncoder().encode(cleaned.html);
        const name = `${slugOf(page.slug, "page")}.html`;
        const file = await ctx.upload({ bytes, filename: name, mime: HTML_UPLOAD_MIME });
        files.push({ name, url: file.url, mime: HTML_MIME, bytes: bytes.length });
        pages.push({ slug: page.slug, ok: true, path: file.path, name, bytes: bytes.length });
      }

      const built = pages.filter((page) => page.ok === true);
      if (built.length === 0) {
        return fail("ما اتبناش أي صفحة من الموقع ده. جرّب وصف أوضح أو أقل تفصيلاً.", "no_pages");
      }

      const lines = [
        `الموقع جاهز: ${built.length} ${built.length === 1 ? "صفحة" : "صفحات"}، كل صفحة ملف مستقل يفتح لوحده وفيه نفس الستايل. الروابط صالحة لمدة ساعة.`,
      ];
      const failed = pages.filter((page) => page.ok !== true);
      if (failed.length) {
        lines.push(`ما اتعملش: ${failed.map((page) => `${String(page.slug)} (${String(page.reason)})`).join("، ")}.`);
      }
      if (taken.size) lines.push(`شلت من الصفحات: ${[...taken].join("، ")}.`);

      return {
        ok: true,
        text: lines.join("\n"),
        files,
        data: { title: plan.title, pages, removed: [...taken], bytes: files.reduce((total, file) => total + file.bytes, 0) },
      };
    },
  },
];

/**
 * The plan as the model wrote it, validated: a name, a stylesheet within the cap, and one to four
 * pages with unique slugs. Anything else is refused rather than trimmed into shape.
 */
export function planOf(raw: string): { title: string; css: string; pages: Array<{ slug: string; title: string; outline: string }> } | null {
  const text = String(raw ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const title = String(record.title ?? "").trim().slice(0, 120);
  const css = String(record.css ?? "").trim();
  if (!title || !css || css.length > SITE_LIMITS.css) return null;
  const list = Array.isArray(record.pages) ? record.pages : [];
  if (list.length === 0 || list.length > SITE_LIMITS.pages) return null;

  const pages: Array<{ slug: string; title: string; outline: string }> = [];
  const seen = new Set<string>();
  for (const [index, entry] of list.entries()) {
    const page = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    const slug = slugOf(page.slug, index === 0 ? "index" : `page-${index + 1}`);
    if (seen.has(slug)) return null;
    seen.add(slug);
    pages.push({
      slug,
      title: String(page.title ?? "").trim().slice(0, 120) || title,
      outline: String(page.outline ?? "").trim().slice(0, 300),
    });
  }
  return { title, css, pages };
}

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
