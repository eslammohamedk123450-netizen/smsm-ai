/**
 * What he actually sees.
 *
 * Telegram renders nothing unless the message is sent with a parse mode, and the webhook sends plain
 * text. So every `**bold**` she composes arrives as literal asterisks: on 14 Dec he read
 * «**جيميلك: رسالة واحدة**» with the stars in it. A stray asterisk in a warm reply reads worse than no
 * bold at all.
 *
 * This removes emphasis markers and leaves everything else alone. Code fences are not touched: a
 * triple-backtick block is a deliberate shape the person asked for, not decoration.
 */
export function stripMarkdownEmphasis(text: string): string {
  if (!text) return text;
  const parts: string[] = [];
  let rest = text;
  // Keep fenced blocks exactly as they are; only the prose between them is cleaned.
  const fence = /```[\s\S]*?```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = fence.exec(rest)) !== null) {
    parts.push(cleanProse(rest.slice(lastIndex, match.index)));
    parts.push(match[0]);
    lastIndex = match.index + match[0].length;
  }
  parts.push(cleanProse(rest.slice(lastIndex)));
  return parts.join("");
}

function cleanProse(text: string): string {
  if (!text) return text;
  return text
    // **bold** and __bold__ -> the words only
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    // a leading heading marker at the start of a line: "## title" -> "title"
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "")
    // inline code ticks around a short word -> the word, but never a line that is a fence
    .replace(/`([^`\n]{1,80})`/g, "$1");
}
