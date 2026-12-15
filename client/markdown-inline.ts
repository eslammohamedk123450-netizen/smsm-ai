// Inline markdown parsing kept free of React Native imports so it can be tested directly.
export type InlineToken = { type: "text" | "bold" | "italic" | "code" | "link" | "image"; text: string; url?: string };

// The outer group must not capture: when it did, every alternative shifted by one, match[1] was
// always the whole match, so every formatted run was read as an image with no url and dropped.
const inlinePattern = /(?:!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|`([^`]+)`|\*\*(.+?)\*\*|__(.+?)__|\*(.+?)\*|_(.+?)_|(https?:\/\/[^\s<>()]+))/g;

function appendPlainTokens(tokens: InlineToken[], text: string) {
  if (text) tokens.push({ type: "text", text });
}

export function parseInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let cursor = 0;
  inlinePattern.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = inlinePattern.exec(text)) !== null) {
    if (match.index > cursor) appendPlainTokens(tokens, text.slice(cursor, match.index));
    const raw = match[0];
    if (match[2]) tokens.push({ type: "image", text: match[1], url: match[2] });
    else if (match[4]) tokens.push({ type: "link", text: match[3], url: match[4] });
    else if (match[5]) tokens.push({ type: "code", text: match[5] });
    else if (match[6] || match[7]) tokens.push({ type: "bold", text: match[6] || match[7] });
    else if (match[8] || match[9]) tokens.push({ type: "italic", text: match[8] || match[9] });
    else if (match[10]) {
      const cleanUrl = match[10].replace(/[.,!?،؛]+$/u, "");
      if (cleanUrl) tokens.push({ type: "link", text: cleanUrl, url: cleanUrl });
      const trailing = match[10].slice(cleanUrl.length);
      if (trailing) tokens.push({ type: "text", text: trailing });
    }
    cursor = match.index + raw.length;
  }
  if (cursor < text.length) appendPlainTokens(tokens, text.slice(cursor));
  if (!tokens.length) appendPlainTokens(tokens, text);
  return tokens;
}
