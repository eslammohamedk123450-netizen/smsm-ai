// Links that may appear in a sentence a person reads.
//
// The rule this file enforces, and the reason it exists: our machinery must not show up in a
// friendship. A skill can hand back a vendor's sign-in URL, a provider's dashboard, an internal
// id - and any of those pasted into a chat reads as plumbing leaking, which is exactly what
// happened when a composio link landed in a conversation about a birthday email.
//
// So a link in a reply is either ours or it is not sent. Ours is the site he already uses. Anything
// else is removed from the sentence, and a sentence that was nothing but that link is replaced by
// plain words from the caller.

/** Hosts a person may be sent a link to. Only our own site. */
export const OUR_HOSTS: ReadonlySet<string> = new Set([
  "solina.suly.cloud",
  "suly.cloud",
]);

/**
 * Official sources, which are not plumbing.
 *
 * The rule above removes a link because it is our machinery showing: a vendor's sign-in page, a
 * provider's dashboard. An official schedule page is the opposite — it is where the answer lives, and
 * a refusal that names it is the only kind he can act on. So these hosts are allowed by name, added
 * one at a time after the page was checked against the live site.
 *
 * enr.gov.eg: the Egyptian National Railways train schedule, checked 13 Dec 2026 (Trip Date and
 * Departure Station fields on the page). It is named in liveSourceAnswer for train questions.
 */
export const OFFICIAL_SOURCE_HOSTS: ReadonlySet<string> = new Set([
  "enr.gov.eg",
]);

const URL_PATTERN = /https?:\/\/[^\s<>"'«»)\]]+/gi;

function hostOf(raw: string): string | null {
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Whether one URL is one a person may be sent.
 *
 * `extraHosts` exists for the one case that is not the public site: our own project's storage,
 * where a file he asked for actually lives. Without it, applying this rule to a reply would strip
 * the link to his own document.
 */
export function isOurUrl(
  raw: string,
  extraHosts: Iterable<string> = [],
): boolean {
  const host = hostOf(raw.trim());
  if (!host) return false;
  const allowed = new Set<string>([...OUR_HOSTS, ...OFFICIAL_SOURCE_HOSTS, ...extraHosts]);
  if (allowed.has(host)) return true;
  // A subdomain of one of ours is still ours.
  for (const entry of allowed) {
    if (host === entry || host.endsWith(`.${entry}`)) return true;
  }
  return false;
}

/** Every URL in the text that is not ours, in the order they appear. */
export function foreignLinksIn(
  text: string,
  extraHosts: Iterable<string> = [],
): string[] {
  const found = text.match(URL_PATTERN) ?? [];
  return found.filter((url) => !isOurUrl(url, extraHosts));
}

/** True when the text carries at least one link that is not ours. */
export function hasForeignLink(
  text: string,
  extraHosts: Iterable<string> = [],
): boolean {
  return foreignLinksIn(text, extraHosts).length > 0;
}

/**
 * The same sentence with every link that is not ours taken out.
 *
 * The leftover fragment is tidied: a line that was only a link disappears, and the words that
 * introduced it («اللينك:») go with it rather than dangling in front of nothing. Our own links are
 * left exactly as they are.
 */
export function stripForeignLinks(
  text: string,
  extraHosts: Iterable<string> = [],
): string {
  if (!hasForeignLink(text, extraHosts)) return text;
  const kept: string[] = [];
  // The sources block is ours: we composed it, and every link in it points at a page the turn opened.
  // Measured 19 Dec: 15 replies across six builds from v572 to v596 carried a sources list, and not one
  // carried a link - this function took them all, because a source host is never a storage host, so
  // every source was "foreign" by definition. A sources list without links is not a sources list.
  let inSourcesBlock = false;
  for (const line of text.split("\n")) {
    if (/^\s*المصادر\s*:/u.test(line)) {
      inSourcesBlock = true;
      kept.push(line);
      continue;
    }
    if (inSourcesBlock) {
      if (line.trim() === "") inSourcesBlock = false;
      kept.push(line);
      continue;
    }
    const urls = line.match(URL_PATTERN) ?? [];
    if (urls.length === 0) {
      kept.push(line);
      continue;
    }
    const foreign = urls.filter((url) => !isOurUrl(url, extraHosts));
    if (foreign.length === 0) {
      kept.push(line);
      continue;
    }
    let next = line;
    for (const url of foreign) next = next.split(url).join("");
    // A line that was nothing but the link goes away with it; a line that still says something
    // keeps its words and loses only the link.
    if (!next.replace(/[\s:،,.!?\-–—()«»]+/g, "")) continue;
    kept.push(next.replace(/[ \t]{2,}/g, " ").trim());
  }
  // The hole the removal leaves is filled here, where it is made. Measured on v646 (`10acbf0d`):
  // «مقدرتش أتأكد من سعر بتاريخ ٢٠ ديسمبر ().» reached the person, because stripEmptyParens runs
  // earlier in the turn and this guard runs after it. A guard that makes a hole fills its own hole.
  return kept.join("\n").replace(/\(\s*\)/gu, "").replace(/[ \t]{2,}/gu, " ").trim();
}
