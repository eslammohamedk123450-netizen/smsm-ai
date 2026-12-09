/**
 * Files a reply hands over.
 *
 * The router writes the file into our own storage and the message carries a reference
 * (`solina-file:<encoded path>`), never a provider URL with an expiry on it. This module turns that
 * reference into a download that runs with the person's own session, so nothing technical is ever
 * printed on screen and nothing on screen can expire.
 */

export const FILE_REF_SCHEME = "solina-file:";
const BUCKET = "suly-media";

/** Every file link in a reply: our own reference, and the storage links older replies still carry. */
const FILE_LINK = /\[([^\]\n]+)\]\((solina-file:[^\s)]+|https?:\/\/[^\s)]+\/storage\/v1\/object\/[^\s)]+)\)/gu;

export interface FileLink {
  name: string;
  href: string;
}

/** The storage path inside a reference, or null when the href is a plain URL. */
export function fileRefPath(href: string): string | null {
  if (!href.startsWith(FILE_REF_SCHEME)) return null;
  try {
    const path = decodeURIComponent(href.slice(FILE_REF_SCHEME.length));
    return path && !path.includes("..") ? path : null;
  } catch {
    return null;
  }
}

/** The file links in a reply, in order, with the text that surrounds them. */
export function splitFileLinks(content: string): Array<{ text?: string; file?: FileLink }> {
  const parts: Array<{ text?: string; file?: FileLink }> = [];
  let cursor = 0;
  FILE_LINK.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = FILE_LINK.exec(content)) !== null) {
    if (match.index > cursor) parts.push({ text: content.slice(cursor, match.index) });
    parts.push({ file: { name: match[1], href: match[2] } });
    cursor = match.index + match[0].length;
  }
  if (cursor < content.length) parts.push({ text: content.slice(cursor) });
  return parts;
}

/** True when the reply hands over at least one file. */
export function hasFileLink(content: string): boolean {
  return splitFileLinks(content).some((part) => part.file);
}

