// One page from a brief: the model call, the sanitiser, and the summary. Shared by site.build_page
// (hands the file back) and design.website (builds it and publishes it), so both refuse the same
// things for the same reasons and neither can ship a page the other would have cleaned.
import { extractHtml, pageSummary, sanitisePage } from "./sanitise.ts";
import type { SkillContext } from "../../types.ts";

/** One page in one completion. A site is several pages, and each is its own call. */
export const PAGE_MAX_TOKENS = 2600;

/** A page that becomes a file name: no path separators, no control characters, never empty. */
export const safeFileName = (value: string, fallback: string) =>
  value.replace(/[\\/:*?"<>|\n\r\t]/g, " ").trim().slice(0, 60) || fallback;

export const PAGE_PROMPT = [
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

export interface BuiltPage {
  ok: true;
  html: string;
  title: string;
  headings: string[];
  /** What the sanitiser took out, said in words, because a page that lost a section is noticed later. */
  removed: string[];
  bytes: number;
}

export interface PageRefusal {
  ok: false;
  reason: string;
  text: string;
}

/**
 * Builds one page. Nothing is stored here: the caller decides whether the result becomes a file, a
 * published page, or nothing at all. A model that answers with something that is not a page, or a
 * page that cannot be cleaned, is a refusal with a sentence for the person, never a half-page.
 */
export async function buildPageFromBrief(
  brief: string,
  audience: string,
  ctx: SkillContext,
): Promise<BuiltPage | PageRefusal> {
  if (!ctx.llm) throw new Error("llm_unavailable");

  const reply = await ctx.llm({
    messages: [
      { role: "system", content: PAGE_PROMPT },
      {
        role: "user",
        content: audience
          ? `${brief}\n\nالجمهور: ${audience}`
          : brief.slice(0, 6000),
      },
    ],
    maxTokens: PAGE_MAX_TOKENS,
    temperature: 0.4,
  });

  const html = extractHtml(reply);
  if (!html) {
    return {
      ok: false,
      reason: "no_page",
      text:
        "الموديل مردّش بصفحة HTML كاملة، فما اتحفظش أي ملف. جرّب وصف أوضح للموقع.",
    };
  }
  const page = sanitisePage(html);
  if (!page.ok) return { ok: false, reason: page.reason, text: page.text };

  const summary = pageSummary(page.html);
  const removed = page.removed.filter((item) => !item.startsWith("added "));
  return {
    ok: true,
    html: page.html,
    title: summary.title,
    headings: summary.headings,
    removed,
    bytes: new TextEncoder().encode(page.html).byteLength,
  };
}
