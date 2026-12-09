// A page the agent built is still a page: it runs in a browser, so what it is allowed to contain is
// a decision the code makes, not a request in the prompt. This module is the family's allowlist for
// page content, and it runs after the model, on the bytes that would ship.
//
// Deny first, then verify. A regex scrubber is the wrong tool for hostile HTML in general; here it
// is the right shape because the input is our own model's output for one person, the deny list is
// the whole point, and the last step refuses rather than returns anything the scrub did not clean.
// Nothing half-scrubbed ever leaves this function.

export const PAGE_LIMITS = {
  /** A page bigger than this is not a page the model should be writing in one call. */
  bytes: 200_000,
  /** An inline data: image is allowed, up to this, because it travels with the file. */
  inlineImage: 60_000,
} as const;

/** Tags removed with everything inside them: they load or run something from somewhere else. */
const DROP_WITH_CONTENT = [
  "script",
  "iframe",
  "object",
  "embed",
  "noscript",
  "template",
  "svg:script",
];

/** Tags removed but with their contents kept: the markup stays, the capability goes. */
const DROP_TAG_ONLY = ["form", "link", "base", "meta:refresh"];

export type PageResult =
  | { ok: true; html: string; removed: string[] }
  | { ok: false; reason: string; text: string };

function stripWithContent(
  html: string,
  tag: string,
  removed: string[],
): string {
  const pattern = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, "gi");
  if (pattern.test(html)) {
    removed.push(tag);
    return html.replace(pattern, "");
  }
  // An unclosed one is worse than a closed one: drop the rest of the document from that point.
  const open = new RegExp(`<${tag}\\b[^>]*>`, "gi");
  if (open.test(html)) {
    removed.push(`${tag} (unclosed)`);
    return html.replace(new RegExp(`<${tag}\\b[\\s\\S]*$`, "i"), "");
  }
  return html;
}

/** Attributes that execute, navigate to a script, or reach another origin to load something. */
function scrubAttributes(html: string, removed: string[]): string {
  let out = html;

  // Event handlers: onclick, onerror, onload, on* anything.
  if (/\son[a-z]+\s*=/i.test(out)) {
    removed.push("event handler");
    out = out.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  }

  // javascript:, vbscript: and inline data: documents in a URL attribute.
  if (
    /(?:href|src|action|formaction)\s*=\s*["']?\s*(?:javascript|vbscript|data:text\/html)/i
      .test(out)
  ) {
    removed.push("script url");
    out = out.replace(
      /(href|src|action|formaction)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi,
      (match, name: string, value: string) =>
        /^\s*["']?\s*(?:javascript|vbscript|data:text\/html)/i.test(value)
          ? `${name}="#"`
          : match,
    );
  }

  // Anything that loads from another origin: images, stylesheets, fonts, media, frames, preloads.
  const external =
    /(\s(?:src|srcset|poster|data|background|href)\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)/gi;
  out = out.replace(
    external,
    (match, prefix: string, raw: string, offset: number, whole: string) => {
      const value = raw.replace(/^["']|["']$/g, "");
      if (!/^https?:\/\//i.test(value)) return match;
      // A link the person can choose to follow loads nothing by itself; everything else is dropped.
      const tag =
        whole.slice(0, offset).match(/<([a-z][a-z0-9-]*)\b[^>]*$/i)?.[1]
          ?.toLowerCase() ?? "";
      if (tag === "a" && /^href\s*=/i.test(prefix.trim())) return match;
      removed.push(`external ${prefix.trim().replace(/\s*=$/, "")}`);
      return `${prefix}"#"`;
    },
  );

  // A refresh that leaves the page, and a remote favicon, are the same class of thing.
  if (/http-equiv\s*=\s*["']?refresh/i.test(out)) {
    removed.push("meta refresh");
    out = out.replace(/<meta[^>]*http-equiv\s*=\s*["']?refresh[^>]*>/gi, "");
  }

  return out;
}

/**
 * A style block can still reach another origin: @import and url() load a font, an image or a whole
 * stylesheet without any tag the tag-level rules would see. Only data: urls survive, because they
 * travel with the file.
 */
function scrubCss(html: string, removed: string[]): string {
  return html.replace(
    /<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi,
    (match, attrs: string, css: string) => {
      let body = css;
      if (/@import/i.test(body)) {
        removed.push("css import");
        body = body.replace(/@import[^;]*;?/gi, "");
      }
      if (/expression\s*\(/i.test(body)) {
        removed.push("css expression");
        body = body.replace(/expression\s*\([^)]*\)/gi, "none");
      }
      if (/url\s*\(/i.test(body)) {
        const before = body;
        body = body.replace(
          /url\s*\(\s*(["']?)([^)"']*)\1\s*\)/gi,
          (whole, quote: string, value: string) =>
            /^\s*data:/i.test(value) ? whole : 'url("")',
        );
        if (body !== before) removed.push("css url");
      }
      return `<style${attrs}>${body}</style>`;
    },
  );
}

function ensureViewport(html: string, removed: string[]): string {
  if (/<meta[^>]+name\s*=\s*["']?viewport/i.test(html)) return html;
  removed.push("added viewport");
  return html.replace(
    /<head\b[^>]*>/i,
    (match) =>
      `${match}\n  <meta name="viewport" content="width=device-width, initial-scale=1">`,
  );
}

function ensureDirection(html: string): string {
  const arabic = /[\u0600-\u06FF]/.test(html);
  return html.replace(/<html\b([^>]*)>/i, (match, attrs: string) => {
    let next = attrs;
    if (!/\blang\s*=/i.test(next)) next += arabic ? ' lang="ar"' : ' lang="en"';
    if (!/\bdir\s*=/i.test(next)) next += arabic ? ' dir="rtl"' : ' dir="ltr"';
    return `<html${next}>`;
  });
}

/** What is left that should never be: if any of this survives, the page is refused, not shipped. */
function leftover(html: string): string | null {
  const checks: Array<[RegExp, string]> = [
    [/<script\b/i, "script"],
    [/\son[a-z]+\s*=/i, "event handler"],
    [/(?:href|src)\s*=\s*["']?\s*(?:javascript|vbscript):/i, "script url"],
    [/<(?:iframe|object|embed)\b/i, "frame"],
    [/<form\b/i, "form"],
  ];
  for (const [pattern, name] of checks) if (pattern.test(html)) return name;
  return null;
}

/** The page as it may ship, or a refusal in words. */
export function sanitisePage(input: string): PageResult {
  const raw = String(input ?? "").trim();
  if (!raw) {
    return {
      ok: false,
      reason: "empty",
      text: "الصفحة طلعت فاضية، فمفيش حاجة تتحفظ.",
    };
  }
  if (raw.length > PAGE_LIMITS.bytes) {
    return {
      ok: false,
      reason: "too_big",
      text:
        `الصفحة أكبر من الحد (${raw.length} حرفاً، والحد ${PAGE_LIMITS.bytes}). قسّم الموقع على صفحات.`,
    };
  }

  const removed: string[] = [];
  let html = raw;
  for (const tag of DROP_WITH_CONTENT) {
    html = stripWithContent(html, tag, removed);
  }
  for (const tag of DROP_TAG_ONLY) {
    const pattern = new RegExp(`<\\/?${tag}\\b[^>]*>`, "gi");
    if (pattern.test(html)) {
      removed.push(tag);
      html = html.replace(pattern, "");
    }
  }
  html = scrubAttributes(html, removed);
  html = scrubCss(html, removed);

  if (!/<body\b/i.test(html)) {
    return {
      ok: false,
      reason: "no_body",
      text: "اللي رجع مش صفحة HTML كاملة، فما اتحفظش حاجة.",
    };
  }

  html = ensureViewport(html, removed);
  html = ensureDirection(html);

  const bad = leftover(html);
  if (bad) {
    return {
      ok: false,
      reason: "not_clean",
      text: `الصفحة فيها حاجة ممنوعة (${bad}) وما اتنضّفتش، فما هحفظهاش.`,
    };
  }

  if (!/<!doctype\s+html/i.test(html)) html = `<!DOCTYPE html>\n${html}`;
  return { ok: true, html, removed };
}

/** The sections a person recognises, for the summary that comes back with the file. */
export function pageSummary(
  html: string,
): { title: string; headings: string[] } {
  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.replace(
    /<[^>]+>/g,
    "",
  ).trim() ?? "";
  const headings = [...html.matchAll(/<h[12]\b[^>]*>([\s\S]*?)<\/h[12]>/gi)]
    .map((match) =>
      match[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
    )
    .filter(Boolean)
    .slice(0, 8);
  return { title: title.slice(0, 120), headings };
}

/** The code block a model wraps a document in, if it used one. */
export function extractHtml(reply: string): string {
  const fenced = /```(?:html)?\s*\n?([\s\S]*?)```/i.exec(String(reply ?? ""));
  if (fenced) return fenced[1].trim();
  const start = String(reply ?? "").search(/<!doctype\s+html|<html\b/i);
  return start >= 0 ? String(reply).slice(start).trim() : "";
}
