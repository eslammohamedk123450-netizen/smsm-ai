/**
 * Markdown → Telegram HTML.
 *
 * The agent answers in Markdown because that is what the app renders. Telegram
 * would show the raw asterisks, which is exactly the "thin echo of the app"
 * feeling we do not want, so the common subset is translated: fenced blocks,
 * inline code, bold, headings and links. Everything else is escaped as plain
 * text. Italic is deliberately not translated - it is the pattern most likely to
 * mangle ordinary prose (snake_case, bullet dashes) and the loss is invisible.
 */

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>]/g, (char) => ESCAPES[char] ?? char);
}

function escapeAttribute(text: string): string {
  return escapeHtml(text).replace(/"/g, "&quot;");
}

function safeHref(raw: string): string | null {
  const href = raw.trim();
  return /^https?:\/\//i.test(href) || /^mailto:/i.test(href) ? href : null;
}

/** Inline-only conversion, used for the text outside fenced blocks. */
function inline(text: string): string {
  const tokens: string[] = [];
  const stash = (html: string): string => {
    tokens.push(html);
    return `\u0000${tokens.length - 1}\u0000`;
  };

  let working = text.replace(
    /`([^`\n]+)`/g,
    (_match, code: string) => stash(`<code>${escapeHtml(code)}</code>`),
  );
  working = working.replace(
    /\[([^\]\n]+)\]\(([^)\s]+)\)/g,
    (match, label: string, href: string) => {
      const safe = safeHref(href);
      return safe
        ? stash(`<a href="${escapeAttribute(safe)}">${escapeHtml(label)}</a>`)
        : match;
    },
  );
  working = escapeHtml(working);
  working = working.replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
  working = working.replace(/__([^_\n]+)__/g, "<b>$1</b>");
  working = working.replace(/^\s{0,3}#{1,6}\s+(.+)$/gm, "<b>$1</b>");
  return working.replace(
    /\u0000(\d+)\u0000/g,
    (_match, index: string) => tokens[Number(index)] ?? "",
  );
}

export function toTelegramHtml(markdown: string): string {
  const blocks: string[] = [];
  const stashBlock = (html: string): string => {
    blocks.push(html);
    return `\u0001${blocks.length - 1}\u0001`;
  };

  const withBlocks = markdown.replace(
    /```([^\n`]*)\n([\s\S]*?)(?:```|$)/g,
    (_match, rawLang: string, body: string) => {
      const lang = rawLang.trim().split(/\s+/)[0] ?? "";
      const className = lang
        ? ` class="language-${escapeAttribute(lang)}"`
        : "";
      return stashBlock(
        `<pre><code${className}>${
          escapeHtml(body.replace(/\n$/, ""))
        }</code></pre>`,
      );
    },
  );

  const converted = inline(withBlocks);
  return converted.replace(
    /\u0001(\d+)\u0001/g,
    (_match, index: string) => blocks[Number(index)] ?? "",
  );
}

/** Telegram rejects a message whose entities do not parse; this is that answer. */
export function isEntityParseError(description: string): boolean {
  return /can't parse entities|unsupported start tag|unexpected end tag/i.test(
    description,
  );
}
