/**
 * The file the agent made belongs in the chat, not behind a link.
 *
 * The router leaves a signed storage URL in the answer text. A signed URL is
 * temporary by design and it carries the project's own hostname, so the bot
 * does not forward it: it fetches the bytes and uploads the file with
 * sendDocument, and the answer goes out without the link. If the bytes cannot
 * be fetched, the link still does not go out - the owner gets a plain reason
 * instead of a URL that will be dead in an hour.
 *
 * Only links on our own storage host are treated as files, so a link the agent
 * found on the web is left exactly as the agent wrote it.
 */

// A link is either a URL or our own file reference: both are written as [label](target).
const MARKDOWN_LINK = /\[([^\]]*)\]\(((?:https?:\/\/|solina-file:)[^\s)]+)\)/g;
const BARE_URL = /https?:\/\/[^\s<>()]+/g;

const FILE_EXTENSION =
  /\.(pdf|docx?|xlsx?|pptx?|csv|txt|md|zip|png|jpe?g|webp|gif|mp3|mp4|m4a|ogg|wav|json)$/i;

/** The parenthetical a generated-file sentence usually carries with it. */
const EXPIRY_NOTE =
  /\s*[\(\[]\s*(?:الرابط\s+)?(?:صالح|ينتهي|صلاحية)[^\)\]]*[\)\]]/g;

export interface FileLink {
  /** Where the bytes are fetched from. */
  url: string;
  label: string | null;
  /** The target as it was written in the answer, so the line can be stripped whatever it resolves to. */
  source?: string;
}

export interface DownloadOutcome {
  ok: boolean;
  bytes: Uint8Array;
  mimeType: string;
  error: string;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}

function looksLikeFile(url: string, label: string | null): boolean {
  if (label && FILE_EXTENSION.test(label.trim())) return true;
  try {
    const path = new URL(url).pathname;
    if (FILE_EXTENSION.test(path)) return true;
    // A signed object URL may carry a sanitized name that lost its extension.
    return path.includes("/storage/v1/object/");
  } catch {
    return false;
  }
}

/**
 * Every link in the answer that points at a file on our own storage.
 * Ordered by where it appears, deduplicated by URL.
 */
/**
 * Our own file reference, as a fetchable URL.
 *
 * The router hands a built file over as `[name](solina-file:<encoded path>)` - our own scheme, because
 * the app fetches it with the person's session and no expiry ever reaches a screen. The channel only
 * understood storage URLs, so every file handed over by path was dropped: the answer arrived with a
 * link that does nothing, which is what "I asked twice and got nothing" looked like from his side.
 */
const FILE_REF_SCHEME = "solina-file:";

function objectUrlFor(ref: string, objectBase: string): string | null {
  const encoded = ref.slice(FILE_REF_SCHEME.length);
  let path = "";
  try {
    path = decodeURIComponent(encoded);
  } catch {
    return null;
  }
  // A reference that climbs out of its own prefix is not one of ours.
  if (!path || path.includes("..") || path.startsWith("/")) return null;
  return `${objectBase.replace(/\/+$/, "")}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

export function extractFileLinks(
  text: string,
  storageHost: string,
  objectBase = "",
): FileLink[] {
  const host = storageHost.toLowerCase();
  const found: FileLink[] = [];
  const seen = new Set<string>();

  const consider = (url: string, label: string | null): void => {
    if (objectBase && url.startsWith(FILE_REF_SCHEME)) {
      const resolved = objectUrlFor(url, objectBase);
      if (!resolved || seen.has(resolved)) return;
      seen.add(resolved);
      found.push({ url: resolved, label: label?.trim() || null, source: url });
      return;
    }
    if (seen.has(url)) return;
    if (hostOf(url) !== host) return;
    if (!looksLikeFile(url, label)) return;
    seen.add(url);
    found.push({ url, label: label?.trim() || null });
  };

  for (const match of text.matchAll(MARKDOWN_LINK)) {
    consider(match[2], match[1] ?? null);
  }
  const withoutMarkdown = text.replace(MARKDOWN_LINK, " ");
  for (const match of withoutMarkdown.matchAll(BARE_URL)) {
    consider(match[0], null);
  }
  return found;
}

/** The name the file should arrive with, preferring the label the agent wrote. */
export function fileNameFor(link: FileLink): string {
  const label = link.label?.replace(/[\\/\r\n\t]+/g, " ").trim() ?? "";
  if (label.length > 0 && label.length <= 120 && FILE_EXTENSION.test(label)) {
    return label;
  }
  try {
    const segment = new URL(link.url).pathname.split("/").filter(Boolean).pop();
    const decoded = decodeURIComponent(segment ?? "").replace(/[\\/\r\n\t]+/g, " ");
    if (decoded.length > 0 && decoded.length <= 120) return decoded;
  } catch {
    // fall through
  }
  return "file";
}

/** Removes one link from the text, leaving the words around it alone. */
export function stripFileLink(text: string, link: FileLink): string {
  const target = link.source ?? link.url;
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let out = text.replace(
    new RegExp(`\\[([^\\]]*)\\]\\(${escaped}\\)`, "g"),
    (_whole, label: string) => label,
  );
  out = out.replace(new RegExp(escaped, "g"), "");
  return out;
}

/** Tidies what is left after the links are gone. */
export function tidyText(text: string): string {
  return text
    .replace(EXPIRY_NOTE, "")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function downloadFile(
  url: string,
  options: {
    fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
    maxBytes: number;
    /** Sent with the request: our own bucket is private, so the object needs the service role. */
    headers?: Record<string, string>;
  },
): Promise<DownloadOutcome> {
  const doFetch = options.fetchImpl ??
    ((input: string, init?: RequestInit) => fetch(input, init));
  let response: Response;
  try {
    response = await doFetch(url, options.headers ? { headers: options.headers } : undefined);
  } catch (error) {
    return {
      ok: false,
      bytes: new Uint8Array(),
      mimeType: "",
      error: `fetch failed: ${(error as Error).message}`,
    };
  }
  if (!response.ok) {
    return {
      ok: false,
      bytes: new Uint8Array(),
      mimeType: "",
      error: `http ${response.status}`,
    };
  }
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > options.maxBytes) {
    return {
      ok: false,
      bytes: new Uint8Array(),
      mimeType: "",
      error: `too_large:${declared}`,
    };
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength === 0) {
    return {
      ok: false,
      bytes,
      mimeType: "",
      error: "empty body",
    };
  }
  if (bytes.byteLength > options.maxBytes) {
    return {
      ok: false,
      bytes: new Uint8Array(),
      mimeType: "",
      error: `too_large:${bytes.byteLength}`,
    };
  }
  return {
    ok: true,
    bytes,
    mimeType: response.headers.get("content-type") ?? "application/octet-stream",
    error: "",
  };
}
