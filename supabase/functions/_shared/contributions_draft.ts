/**
 * A contribution, read from the link the person pasted.
 *
 * The /contributions/ page posts a GitHub link and expects back a row it can show: the link, what
 * was read, and what the proof decided. The table and its states already exist
 * (20261213060000_skill_contributions.sql); what did not exist is anything that writes one, so the
 * page's form posted to a function that answers 404 and the form was dead while looking alive.
 *
 * This module is the reading half of that write, kept pure so it can be tested without a network:
 *
 *   - only https links on github.com and raw.githubusercontent.com are read, because a server that
 *     fetches whatever address a page hands it is an open door into the private network;
 *   - a repo or a folder link is a LISTING, not a skill: it returns the skill files it found and
 *     stores nothing, which is what the page's candidate list is for;
 *   - a file link is fetched, hashed and stored as `drafted` with the bytes it actually read. The
 *     steps are empty on purpose: the extractor that turns a playbook into steps is not in this
 *     tree, and a row that claimed steps it never read would be the lie the page cannot show.
 *
 * The proof half (`prove`) is deliberately absent here too. A state of `proven` is written only by
 * something that ran the skill's test, and nothing in this tree can run one, so the function refuses
 * that action in plain words rather than flipping a row to a state it did not earn.
 */

export const MAX_CONTRIBUTION_BYTES = 256_000;

const GITHUB_HOSTS = new Set(["github.com", "www.github.com", "raw.githubusercontent.com"]);

export type ContributionLink = {
  kind: "repo" | "folder" | "file";
  /** `owner/repo`, and the ref after `@` when the link names one. */
  ref: string;
  /** The path inside the repository, for a folder or a file. */
  path: string;
  /** The address to fetch: the raw file for a file, the contents API for a listing. */
  fetchUrl: string;
  /** What the person pasted, unchanged, for the row and for the message back. */
  url: string;
};

export type LinkVerdict =
  | { ok: true; link: ContributionLink }
  | { ok: false; code: "not_a_link" | "not_github" | "not_https" | "unreadable"; message: string };

function asUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/**
 * What the link is, or why it cannot be read.
 *
 * A URL the person pasted is data, never a direction: the host is checked against a fixed list
 * before anything is fetched, and the fetch that follows goes to a URL this module built.
 */
export function readContributionLink(raw: string): LinkVerdict {
  const text = String(raw ?? "").trim();
  if (!text) return { ok: false, code: "not_a_link", message: "الصق لينك GitHub الأول." };
  const url = asUrl(text);
  if (!url) return { ok: false, code: "not_a_link", message: "ده مش لينك. الصق لينك من GitHub." };
  if (url.protocol !== "https:") {
    return { ok: false, code: "not_https", message: "اللينك لازم يبدأ بـ https." };
  }
  const host = url.hostname.toLowerCase();
  if (!GITHUB_HOSTS.has(host)) {
    return { ok: false, code: "not_github", message: "المساهمة بتتقرا من GitHub بس: مستودع، فولدر، أو ملف." };
  }

  const parts = url.pathname.split("/").filter((part) => part.length > 0);

  // raw.githubusercontent.com/owner/repo/ref/path/to/file
  if (host === "raw.githubusercontent.com") {
    if (parts.length < 4) {
      return { ok: false, code: "unreadable", message: "اللينك ناقص: لازم يكون ملف جوّه مستودع." };
    }
    const [owner, repo, ref, ...rest] = parts;
    return {
      ok: true,
      link: {
        kind: "file",
        ref: `${owner}/${repo}@${ref}`,
        path: rest.join("/"),
        fetchUrl: url.toString(),
        url: text,
      },
    };
  }

  if (parts.length < 2) {
    return { ok: false, code: "unreadable", message: "اللينك ناقص: لازم يكون مستودع أو ملف جوّه مستودع." };
  }
  const [owner, repo, ...rest] = parts;
  const slug = `${owner}/${repo}`;

  if (rest.length === 0) {
    return {
      ok: true,
      link: {
        kind: "repo",
        ref: slug,
        path: "",
        fetchUrl: `https://api.github.com/repos/${slug}/contents`,
        url: text,
      },
    };
  }

  if (rest[0] === "tree" && rest.length >= 2) {
    const branch = rest[1];
    const path = rest.slice(2).join("/");
    return {
      ok: true,
      link: {
        kind: "folder",
        ref: `${slug}@${branch}`,
        path,
        fetchUrl: `https://api.github.com/repos/${slug}/contents/${path}?ref=${encodeURIComponent(branch)}`,
        url: text,
      },
    };
  }

  if ((rest[0] === "blob" || rest[0] === "raw") && rest.length >= 3) {
    const branch = rest[1];
    const path = rest.slice(2).join("/");
    return {
      ok: true,
      link: {
        kind: "file",
        ref: `${slug}@${branch}`,
        path,
        fetchUrl: `https://raw.githubusercontent.com/${slug}/${branch}/${path}`,
        url: text,
      },
    };
  }

  return { ok: false, code: "unreadable", message: "الشكل ده من لينكات GitHub مش مفهوم. افتح الملف نفسه والصق لينكه." };
}

/** A skill file the listing found: what the person picks from when they pasted a repo or a folder. */
export type SkillCandidate = { name: string; path: string; url: string };

/** True for the files that can carry a playbook. Anything else is not offered as a candidate. */
export function looksLikeSkillFile(path: string): boolean {
  const name = path.split("/").pop() ?? path;
  return /\.(md|mdx|txt)$/i.test(name);
}

/** The candidates in a GitHub contents listing, or a refusal when there are none. */
export function candidatesFromListing(input: {
  slug: string;
  branch: string;
  entries: unknown;
}): SkillCandidate[] {
  const entries = Array.isArray(input.entries) ? input.entries : [];
  const found: SkillCandidate[] = [];
  for (const entry of entries) {
    const row = (entry ?? {}) as Record<string, unknown>;
    const type = String(row.type ?? "");
    const path = String(row.path ?? "");
    if (!path) continue;
    if (type !== "file" || !looksLikeSkillFile(path)) continue;
    found.push({
      name: path.split("/").pop() ?? path,
      path,
      url: `https://github.com/${input.slug}/blob/${input.branch}/${path}`,
    });
  }
  return found;
}

/** The name the row carries: his, or the file's own, never an invented title. */
export function contributionName(given: unknown, path: string, firstHeading: string | null): string {
  const typed = String(given ?? "").replace(/\s+/g, " ").trim();
  if (typed.length >= 3) return typed.slice(0, 120);
  const heading = String(firstHeading ?? "").replace(/^#+\s*/, "").replace(/\s+/g, " ").trim();
  if (heading.length >= 3) return heading.slice(0, 120);
  const file = (path.split("/").pop() ?? "").replace(/\.(md|mdx|txt)$/i, "").replace(/[-_]+/g, " ").trim();
  return (file || "مساهمة").slice(0, 120);
}

/**
 * The description the row carries: the file's own first paragraph, trimmed to what the column
 * allows. Not a summary - nothing here writes a sentence the file does not contain.
 */
export function contributionDescription(content: string): string {
  const lines = String(content ?? "").split(/\r?\n/);
  const paragraphs: string[] = [];
  let current: string[] = [];
  for (const line of lines) {
    const text = line.trim();
    if (!text) {
      if (current.length) paragraphs.push(current.join(" "));
      current = [];
      continue;
    }
    if (text.startsWith("#")) {
      if (current.length) paragraphs.push(current.join(" "));
      current = [];
      continue;
    }
    current.push(text);
  }
  if (current.length) paragraphs.push(current.join(" "));
  const first = paragraphs.find((paragraph) => paragraph.length >= 10) ?? "";
  return first.slice(0, 1200);
}

/** The first heading of a file, used for the name when the person did not type one. */
export function firstHeading(content: string): string | null {
  for (const line of String(content ?? "").split(/\r?\n/)) {
    const match = /^\s{0,3}#{1,6}\s+(.+)$/.exec(line);
    if (match) return match[1].trim();
  }
  return null;
}

/** Lowercase sha256 of the bytes that were read: the column's own format, and the duplicate key. */
export async function contentHash(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as unknown as BufferSource);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The row this module writes: exactly the columns the migration declares, and nothing invented. */
export function contributionRow(input: {
  userId: string;
  link: ContributionLink;
  name: string;
  description: string;
  contentHash: string;
  bytes: number;
}): Record<string, unknown> {
  return {
    user_id: input.userId,
    name: input.name,
    description: input.description,
    when_to_use: "",
    trigger_example: "",
    // Empty on purpose: the extractor that turns a playbook into steps is not in this tree, and a
    // row that filled this with a guess would be the lie the page has no way to show.
    steps: [],
    tools: [],
    source_kind: input.link.kind === "file" ? "file" : input.link.kind,
    source_url: input.link.url,
    source_ref: input.link.ref,
    source_path: input.link.path,
    source_sha: "",
    content_hash: input.contentHash,
    bytes: input.bytes,
    state: "drafted",
    visibility: "community",
  };
}

/** What the person reads when the row is stored. Never that the skill works. */
export function draftStoredLine(name: string, bytes: number): string {
  return `اتحفظت مسودة «${name}» (${bytes} بايت). لسه ما اتجرّبتش: المسودة مش مهارة شغالة لحد ما اختبارها ينجح.`;
}
