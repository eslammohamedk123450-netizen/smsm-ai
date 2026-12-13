// Reading the source a link points at.
//
// GitHub only, anonymously, with a size cap and a timeout. What comes back is one text file: the
// skill file when the link names one, and when the link names a repo or a folder, the file inside
// it that is meant to be a skill (SKILL.md first, README.md as the fallback).
import { sha256Hex } from "../prompt_keys.ts";
import type { FetchedSource, Refusal, SourceLink } from "./types.ts";

export const SKILL_FILE_CANDIDATES = ["SKILL.md", "skill.md", "SKILL.markdown", "README.md", "readme.md", "index.md"];
export const MAX_SOURCE_BYTES = 256 * 1024;
const DEFAULT_TIMEOUT_MS = 12_000;
const API = "https://api.github.com";
const RAW = "https://raw.githubusercontent.com";
const TEXT_FILE = /\.(md|markdown|mdc|txt)$/i;

export interface FetchDeps {
  fetch?: typeof fetch;
  maxBytes?: number;
  timeoutMs?: number;
  /** Optional. Without it GitHub answers 60 requests an hour per address, which is plenty for one
   *  person pasting a link and is never a secret we require. */
  token?: string | null;
}

type FetchResult = { ok: true; source: FetchedSource } | { ok: false; refusal: Refusal };

interface GithubEntry {
  name?: string;
  path?: string;
  sha?: string;
  size?: number;
  type?: string;
  download_url?: string | null;
}

function refuse(code: string, message: string, detail?: string): { ok: false; refusal: Refusal } {
  return { ok: false, refusal: { code, message, detail } };
}

function headers(deps: FetchDeps): Record<string, string> {
  const out: Record<string, string> = {
    "Accept": "application/vnd.github+json",
    "User-Agent": "solina-contributions",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (deps.token) out.Authorization = `Bearer ${deps.token}`;
  return out;
}

async function get(deps: FetchDeps, url: string): Promise<{ status: number; body: unknown; text: string }> {
  const doFetch = deps.fetch ?? fetch;
  const response = await doFetch(url, {
    headers: headers(deps),
    signal: AbortSignal.timeout(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS),
  });
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  return { status: response.status, body, text };
}

function statusRefusal(status: number): { ok: false; refusal: Refusal } {
  if (status === 404) return refuse("not_found", "مش لاقي المستودع أو الملف ده. اتأكد إنه موجود وإنه public.");
  if (status === 401 || status === 403 || status === 429) {
    return refuse("rate_limited", "GitHub رفض الطلب دلوقتي. جرّب تاني بعد شوية.");
  }
  return refuse("fetch_failed", `GitHub رجّع خطأ (${status}). جرّب تاني.`);
}

function contentsUrl(owner: string, repo: string, path: string, ref: string): string {
  const encoded = path.split("/").filter(Boolean).map(encodeURIComponent).join("/");
  return `${API}/repos/${owner}/${repo}/contents/${encoded}?ref=${encodeURIComponent(ref)}`;
}

/** The file inside a folder that is meant to be a skill, or a refusal that says what we looked for. */
function pickSkillFile(entries: GithubEntry[]): GithubEntry | null {
  for (const candidate of SKILL_FILE_CANDIDATES) {
    const match = entries.find((entry) => entry.type === "file" && entry.name?.toLowerCase() === candidate.toLowerCase());
    if (match) return match;
  }
  const markdown = entries.filter((entry) => entry.type === "file" && TEXT_FILE.test(entry.name ?? ""));
  return markdown.length === 1 ? markdown[0] : null;
}

async function readFile(deps: FetchDeps, link: SourceLink, entry: GithubEntry, ref: string): Promise<FetchResult> {
  const path = entry.path ?? link.path;
  const bytes = typeof entry.size === "number" ? entry.size : 0;
  const cap = deps.maxBytes ?? MAX_SOURCE_BYTES;
  if (bytes > cap) {
    return refuse("too_large", `الملف أكبر من المسموح (${Math.round(cap / 1024)} كيلو).`);
  }
  if (path && !TEXT_FILE.test(path)) {
    return refuse("unsupported_file", "الملف ده مش نص. بنقرا ملفات markdown بس (SKILL.md أو README.md).");
  }
  const url = entry.download_url || `${RAW}/${link.owner}/${link.repo}/${ref}/${path.split("/").map(encodeURIComponent).join("/")}`;
  const response = await get(deps, url);
  if (response.status !== 200) return statusRefusal(response.status);
  const text = response.text;
  if (new TextEncoder().encode(text).length > cap) {
    return refuse("too_large", `الملف أكبر من المسموح (${Math.round(cap / 1024)} كيلو).`);
  }
  if (!text.trim()) return refuse("empty_file", "الملف فاضي.");
  return {
    ok: true,
    source: {
      kind: link.kind,
      url: link.url,
      owner: link.owner,
      repo: link.repo,
      ref,
      path: path || entry.name || "",
      sha: String(entry.sha ?? ""),
      bytes: new TextEncoder().encode(text).length,
      text,
      contentHash: await sha256Hex(text),
    },
  };
}

/** Fetch the one text file a link names. */
export async function fetchSource(link: SourceLink, deps: FetchDeps = {}): Promise<FetchResult> {
  try {
    let ref = link.ref;
    if (!ref) {
      const repo = await get(deps, `${API}/repos/${link.owner}/${link.repo}`);
      if (repo.status !== 200) return statusRefusal(repo.status);
      const defaultBranch = (repo.body as { default_branch?: string } | null)?.default_branch;
      if (!defaultBranch) return refuse("not_found", "مش لاقي المستودع ده.");
      ref = defaultBranch;
    }

    /* A branch name can contain a slash (release/v1), and a link writes it the same way it writes
       a path: /blob/release/v1/skills/x.md. So the first attempt is the ref as written, and when it
       misses, the next attempts fold one more path segment into the ref. Three is enough for any
       branch name a person actually types, and a plain branch costs one request. */
    const segments = link.path.split("/").filter(Boolean);
    const attempts: Array<{ ref: string; path: string }> = [];
    for (let i = 0; i <= Math.min(2, segments.length); i++) {
      attempts.push({ ref: [ref, ...segments.slice(0, i)].join("/"), path: segments.slice(i).join("/") });
    }

    let listing = await get(deps, contentsUrl(link.owner, link.repo, attempts[0].path, attempts[0].ref));
    let used = attempts[0];
    for (const attempt of attempts.slice(1)) {
      if (listing.status === 200) break;
      if (listing.status !== 404) break;
      listing = await get(deps, contentsUrl(link.owner, link.repo, attempt.path, attempt.ref));
      used = attempt;
    }
    if (listing.status !== 200) return statusRefusal(listing.status);
    ref = used.ref;

    const body = listing.body;
    if (Array.isArray(body)) {
      const picked = pickSkillFile(body as GithubEntry[]);
      if (!picked) {
        return refuse(
          "no_skill_file",
          "الفولدر ده مفيهوش ملف مهارة. لازم يكون فيه SKILL.md أو README.md.",
          `looked for ${SKILL_FILE_CANDIDATES.join(", ")}`,
        );
      }
      return await readFile(deps, link, picked, ref);
    }
    if (body && typeof body === "object") {
      const entry = body as GithubEntry;
      if (entry.type === "dir") {
        const inner = await get(deps, contentsUrl(link.owner, link.repo, entry.path ?? "", ref));
        if (inner.status !== 200) return statusRefusal(inner.status);
        const picked = Array.isArray(inner.body) ? pickSkillFile(inner.body as GithubEntry[]) : null;
        if (!picked) return refuse("no_skill_file", "الفولدر ده مفيهوش ملف مهارة. لازم يكون فيه SKILL.md أو README.md.");
        return await readFile(deps, link, picked, ref);
      }
      if (entry.type !== "file") return refuse("unsupported_file", "اللينك ده مش ملف. ابعت لينك الملف نفسه.");
      return await readFile(deps, link, entry, ref);
    }
    return refuse("not_found", "مش لاقي حاجة على اللينك ده.");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/timeout|abort/i.test(message)) return refuse("timeout", "GitHub اتأخر في الرد. جرّب تاني.");
    return refuse("unreachable", "مش قادر أوصل GitHub دلوقتي. جرّب تاني.", message);
  }
}

/**
 * The skill files inside a repository, for the most common first paste: a whole repo.
 *
 * One request to the git tree, not one per folder: a repo root that carries no SKILL.md of its own
 * usually carries several under a skills directory, and the useful answer is "here they are", not
 * "no steps in this one". A truncated tree (very large repo) simply yields fewer candidates.
 */
/** The branch a link without a ref reads from. */
export async function resolveDefaultBranch(link: SourceLink, deps: FetchDeps = {}): Promise<string | null> {
  try {
    const repo = await get(deps, `${API}/repos/${link.owner}/${link.repo}`);
    if (repo.status !== 200) return null;
    return (repo.body as { default_branch?: string } | null)?.default_branch ?? null;
  } catch {
    return null;
  }
}

export async function listSkillCandidates(link: SourceLink, ref: string, deps: FetchDeps = {}): Promise<Array<{ name: string; path: string; url: string }>> {
  try {
    const response = await get(deps, `${API}/repos/${link.owner}/${link.repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`);
    if (response.status !== 200) return [];
    const tree = (response.body as { tree?: Array<{ path?: string; type?: string }> } | null)?.tree ?? [];
    const files = tree
      .filter((entry) => entry.type === "blob" && typeof entry.path === "string" && /(^|\/)SKILL\.md$/i.test(entry.path))
      .map((entry) => entry.path as string)
      // Shallow first: the skills meant to be picked are usually the ones near the top.
      .sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b))
      .slice(0, 5);
    return files.map((path) => ({
      name: path.split("/").slice(-2, -1)[0] || path,
      path,
      url: `https://github.com/${link.owner}/${link.repo}/blob/${ref}/${path}`,
    }));
  } catch {
    return [];
  }
}
