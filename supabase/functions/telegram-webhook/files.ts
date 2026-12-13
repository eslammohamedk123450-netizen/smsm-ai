/**
 * Files the agent built, sent as files.
 *
 * The router hands a built document over as `[name](solina-file:<encoded path>)` - our own scheme,
 * because the app fetches it with the person's own session and no expiry ever reaches a screen. This
 * channel line was rebuilt on the release tree without the v27 files module, so nothing here ever sent
 * the bytes: a Word request produced a file, and the person received a reference that does nothing.
 *
 * Two rules, and they are the owner's:
 * - the object key comes from the answer the router produced, never rebuilt from a file name;
 * - a file that cannot be fetched is said plainly. It never falls back to a link that does nothing,
 *   because a silent nothing is exactly what this fixes.
 */

export interface FileRef {
  /** Where the bytes are fetched from: our object URL, built from the key in the answer. */
  url: string;
  /** The name the file should arrive with. */
  name: string;
  /** The target exactly as it was written, so the line can be stripped whatever it resolved to. */
  source: string;
}

export const REF_SCHEME = "solina-file:";
// A link is either a URL or our own reference: both are written as [label](target).
const MARKDOWN_LINK = /\[([^\]]*)\]\(((?:https?:\/\/|solina-file:)[^\s)]+)\)/g;
const FILE_EXTENSION = /\.(?:pdf|docx?|xlsx?|pptx?|csv|txt|md|png|jpe?g|webp|zip|mp3|mp4|m4a|ogg)$/i;

/** True when the target names an object of ours rather than somebody else's page. */
function looksLikeFile(target: string, label: string | null): boolean {
  if (label && FILE_EXTENSION.test(label.trim())) return true;
  if (target.startsWith(REF_SCHEME)) return true;
  try {
    const url = new URL(target);
    if (FILE_EXTENSION.test(url.pathname)) return true;
    return url.pathname.includes("/storage/v1/object/");
  } catch {
    return false;
  }
}

/** The object URL for a reference, or null when the reference is not one of ours. */
export function objectUrlFor(ref: string, objectBase: string): string | null {
  if (!objectBase) return null;
  let path = "";
  try {
    path = decodeURIComponent(ref.slice(REF_SCHEME.length));
  } catch {
    return null;
  }
  // A reference that climbs out of its own prefix is not one of ours.
  if (!path || path.startsWith("/") || path.includes("..")) return null;
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return `${objectBase.replace(/\/+$/, "")}/${encoded}`;
}

/**
 * The files an answer hands over.
 *
 * `objectBase` is where our private bucket answers; a signed storage URL in the answer is used as it
 * is, since it already points at the object.
 */
/** The object path inside our bucket, from either shape of URL, or null when it is not ours. */
function objectPathOf(url: string): string | null {
  const marker = "/storage/v1/object/";
  const at = url.indexOf(marker);
  if (at < 0) return null;
  let rest = url.slice(at + marker.length).split(/[?#]/)[0];
  if (rest.startsWith("sign/")) rest = rest.slice("sign/".length);
  if (rest.startsWith("suly-media/")) rest = rest.slice("suly-media/".length);
  try {
    return decodeURIComponent(rest);
  } catch {
    return null;
  }
}

export function fileRefs(
  text: string,
  objectBase: string,
  storageHost = "",
  /** The linked account: a file may only be read from that account's own prefix. */
  ownerId = "",
): FileRef[] {
  const host = storageHost.toLowerCase();
  const found: FileRef[] = [];
  const seen = new Set<string>();
  for (const match of String(text ?? "").matchAll(MARKDOWN_LINK)) {
    const label = (match[1] ?? "").trim();
    const target = match[2] ?? "";
    if (!looksLikeFile(target, label || null)) continue;
    let url = "";
    let key = "";
    if (target.startsWith(REF_SCHEME)) {
      const resolved = objectUrlFor(target, objectBase);
      if (!resolved) continue;
      url = resolved;
      key = decodeURIComponent(target.slice(REF_SCHEME.length));
    } else {
      try {
        if (host && new URL(target).host.toLowerCase() !== host) continue;
      } catch {
        continue;
      }
      url = target;
      key = objectPathOf(target) ?? "";
    }
    // The read is service-role, so it bypasses row-level security: the only thing that keeps a
    // reference inside its own account is this check, and it has to hold on both branches.
    // A key that climbs (`..`) is refused rather than handed to storage to normalise.
    if (!ownerId || !key || key.startsWith("/") || key.includes("..")) continue;
    if (!key.startsWith(`${ownerId}/`)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    const name = label || decodeURIComponent(url.split("/").pop() ?? "file");
    found.push({ url, name, source: target });
  }
  return found;
}

/** The answer with one handover line removed, keeping the name the person can still read. */
/** Take out every reference marker, including the ones that were refused. */
export function stripAllFileRefs(text: string): string {
  let out = text;
  for (const match of text.matchAll(/\[([^\]]*)\]\(solina-file:[^)]*\)/g)) {
    out = out.replace(match[0], match[1]);
  }
  return out.replace(/solina-file:\S*/g, "").replace(/[ \t]+\n/g, "\n").trim();
}

export function stripFileRef(text: string, ref: FileRef): string {
  const escaped = ref.source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text
    .replace(new RegExp(`\\[([^\\]]*)\\]\\(${escaped}\\)`, "g"), (_whole, label: string) => label)
    .replace(new RegExp(escaped, "g"), "");
}
