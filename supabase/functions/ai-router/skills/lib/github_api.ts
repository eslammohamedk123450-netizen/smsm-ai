// The connected-account path for the GitHub skills.
//
// His own connected GitHub account is the only credential these skills use. There is no shared
// deployment token and no fallback: when the account is not connected the skill refuses in words,
// so nothing he asks for can land in a repository that is not his.
//
// The tool that runs is named by the skill (`GITHUB_LIST_REPOSITORY_ISSUES`), never chosen by a
// model from a natural-language description, and `runComposioTool` refuses any slug outside the
// reviewed list in `_shared/composio.ts`. Merging, releasing, forking, deleting a branch and
// changing repository settings have no slug there at all.
import {
  isComposioAccountActive,
  listComposioAccounts,
  readComposioApiKey,
  runComposioTool,
} from "../../../_shared/composio.ts";

export type GithubFailure =
  | "not_connected"
  | "ambiguous_account"
  | "tool_not_allowed"
  | "tool_failed"
  | "no_connection_service";

export class GithubError extends Error {
  constructor(readonly failure: GithubFailure) {
    super(failure);
  }
}

export interface GithubContext {
  supabase?: unknown;
  userId?: string;
}

type RpcClient = { rpc?: (name: string) => Promise<{ data: unknown; error: unknown }> };

async function apiKeyFor(ctx: GithubContext): Promise<string> {
  const supabase = ctx.supabase as RpcClient | null | undefined;
  if (!supabase?.rpc) throw new GithubError("no_connection_service");
  try {
    return await readComposioApiKey(supabase as { rpc: Function });
  } catch {
    throw new GithubError("no_connection_service");
  }
}

/** True when this person has exactly one active GitHub connection. */
export async function githubConnection(ctx: GithubContext): Promise<{ connected: boolean; accounts: number }> {
  const supabase = ctx.supabase as RpcClient | null | undefined;
  if (!supabase?.rpc) return { connected: false, accounts: 0 };
  let apiKey: string;
  try {
    apiKey = await apiKeyFor(ctx);
  } catch {
    return { connected: false, accounts: 0 };
  }
  const accounts = await listComposioAccounts(apiKey, String(ctx.userId ?? ""), "github");
  const active = accounts.filter((account) => isComposioAccountActive(account));
  return { connected: active.length === 1, accounts: active.length };
}

/**
 * Executes one named GitHub tool on this person's connected account.
 * Throws GithubError so a skill can turn each failure into its own sentence.
 */
export async function runGithubTool(
  ctx: GithubContext,
  slug: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const apiKey = await apiKeyFor(ctx);
  const userId = String(ctx.userId ?? "");
  if (!userId) throw new GithubError("not_connected");
  const outcome = await runComposioTool(apiKey, userId, "github", slug, args);
  if (!outcome.ok) throw new GithubError(outcome.unavailable);
  return outcome.result;
}

// ---------------------------------------------------------------------------
// Reading what the tools return
// ---------------------------------------------------------------------------

/** Composio returns a tool payload as an object or as a JSON string, depending on the toolkit. */
export function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** A list of records wherever the toolkit nested it: `items`, `issues`, `result.items`, the root. */
export function recordList(value: unknown, keys: string[]): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object");
  const record = asRecord(value);
  for (const key of keys) {
    const found = record[key];
    if (Array.isArray(found)) return found.filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object");
    if (found && typeof found === "object") {
      const nested = recordList(found, keys);
      if (nested.length > 0) return nested;
    }
  }
  return [];
}

/** The payload inside whatever wrapper the toolkit used: the object itself, or its `data`. */
function unwrap(value: unknown): Record<string, unknown> {
  const record = asRecord(value);
  const inner = record.data;
  if (inner && typeof inner === "object" && !Array.isArray(inner)) return asRecord(inner);
  if (typeof inner === "string" && inner.trim().startsWith("{")) return asRecord(inner);
  return record;
}

/**
 * `owner` and `repo` as GitHub spells them. Accepts `owner/repo` in the owner slot, which is how a
 * person writes a repository out loud, and refuses anything that is not a plain login and name so a
 * value cannot smuggle a path or a query into the request.
 */
export function splitRepo(
  ownerInput: unknown,
  repoInput: unknown,
): { owner: string; repo: string } | null {
  const rawOwner = String(ownerInput ?? "").trim();
  const rawRepo = String(repoInput ?? "").trim();
  if (!rawOwner) return null;
  const slash = rawOwner.indexOf("/");
  const owner = slash === -1 ? rawOwner : rawOwner.slice(0, slash);
  const repo = rawRepo || (slash === -1 ? "" : rawOwner.slice(slash + 1));
  const cleanOwner = owner.trim();
  const cleanRepo = repo.trim().replace(/\.git$/i, "");
  if (!cleanOwner || !cleanRepo) return null;
  // A GitHub login is letters, digits and hyphens; a repository name may also carry dots and
  // underscores. Anything else (a path segment, a query, `..`) is refused rather than sent.
  if (!/^[A-Za-z0-9-]+$/.test(cleanOwner) || !/^[A-Za-z0-9._-]+$/.test(cleanRepo)) return null;
  if (cleanRepo === "." || cleanRepo === "..") return null;
  return { owner: cleanOwner, repo: cleanRepo };
}

export function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(Math.trunc(parsed), min), max);
}

export interface RepoSummary {
  fullName: string;
  description: string | null;
  private: boolean;
  defaultBranch: string | null;
  url: string | null;
  stars: number | null;
  updatedAt: string | null;
}

export function normalizeRepo(raw: unknown): RepoSummary {
  const record = asRecord(raw);
  const stars = Number(record.stargazers_count ?? record.stars);
  return {
    fullName: typeof record.full_name === "string" ? record.full_name : "",
    description: typeof record.description === "string" ? record.description : null,
    private: record.private === true,
    defaultBranch: typeof record.default_branch === "string" ? record.default_branch : null,
    url: typeof record.html_url === "string" ? record.html_url : null,
    stars: Number.isFinite(stars) ? stars : null,
    updatedAt: typeof record.updated_at === "string" ? record.updated_at : null,
  };
}

/** The repository's default branch, read from the repository itself rather than assumed. */
export function defaultBranchOf(payload: unknown): string | null {
  const record = unwrap(payload);
  const nested = asRecord(record.repository);
  const candidate = record.default_branch ?? nested.default_branch;
  return typeof candidate === "string" && candidate.trim() ? candidate.trim() : null;
}

export interface FileText {
  path: string;
  text: string;
  truncated: boolean;
}

const BASE64_ONLY = /^[A-Za-z0-9+/=]+$/;

function base64Bytes(raw: string): Uint8Array | null {
  const compact = raw.replace(/\s+/g, "");
  if (!compact || !BASE64_ONLY.test(compact)) return null;
  try {
    const binary = atob(compact);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

/**
 * A file's text out of a `GITHUB_GET_REPOSITORY_CONTENT` answer. GitHub answers in base64; a tool
 * that already decoded it answers in plain text. Returns null when the bytes are not text, so the
 * skill can refuse a binary file instead of handing back mojibake.
 */
export function fileTextOf(payload: unknown, maxChars = 200_000): FileText | null {
  const record = unwrap(payload);
  const raw = typeof record.content === "string" ? record.content : typeof payload === "string" ? payload : "";
  if (!raw) return null;
  const path = typeof record.path === "string" ? record.path : "";
  const encoding = typeof record.encoding === "string" ? record.encoding.toLowerCase() : "";
  const looksEncoded = encoding === "base64" || (encoding === "" && raw.length > 40 && BASE64_ONLY.test(raw.replace(/\s+/g, "")));
  let text = raw;
  if (looksEncoded) {
    const bytes = base64Bytes(raw);
    if (!bytes) return null;
    if (bytes.includes(0)) return null;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return null;
    }
  }
  const truncated = text.length > maxChars;
  return { path, text: truncated ? text.slice(0, maxChars) : text, truncated };
}

export interface IssueSummary {
  number: number | null;
  title: string;
  state: string;
  url: string | null;
  author: string | null;
  comments: number | null;
  updatedAt: string | null;
}

export function normalizeIssue(raw: unknown): IssueSummary {
  const record = asRecord(raw);
  const number = Number(record.number);
  const comments = Number(record.comments);
  const user = asRecord(record.user);
  return {
    number: Number.isFinite(number) ? number : null,
    title: typeof record.title === "string" ? record.title : "(بدون عنوان)",
    state: typeof record.state === "string" ? record.state : "",
    url: typeof record.html_url === "string" ? record.html_url : null,
    author: typeof user.login === "string" ? user.login : typeof record.user === "string" ? record.user : null,
    comments: Number.isFinite(comments) ? comments : null,
    updatedAt: typeof record.updated_at === "string" ? record.updated_at : null,
  };
}

export interface PullSummary {
  number: number | null;
  title: string;
  state: string;
  draft: boolean;
  url: string | null;
  author: string | null;
  head: string | null;
  base: string | null;
  updatedAt: string | null;
}

export function normalizePull(raw: unknown): PullSummary {
  const record = asRecord(raw);
  const number = Number(record.number);
  const user = asRecord(record.user);
  const head = asRecord(record.head);
  const base = asRecord(record.base);
  return {
    number: Number.isFinite(number) ? number : null,
    title: typeof record.title === "string" ? record.title : "(بدون عنوان)",
    state: typeof record.state === "string" ? record.state : "",
    draft: record.draft === true,
    url: typeof record.html_url === "string" ? record.html_url : null,
    author: typeof user.login === "string" ? user.login : null,
    head: typeof head.ref === "string" ? head.ref : null,
    base: typeof base.ref === "string" ? base.ref : null,
    updatedAt: typeof record.updated_at === "string" ? record.updated_at : null,
  };
}

/** A commit answer: the new commit's SHA and the page for it, when the tool returned them. */
export function commitOf(payload: unknown): { sha: string | null; url: string | null } {
  const record = unwrap(payload);
  const commit = asRecord(record.commit);
  const sha = typeof commit.sha === "string" ? commit.sha : typeof record.sha === "string" ? record.sha : null;
  const url = typeof commit.html_url === "string" ? commit.html_url : typeof record.html_url === "string" ? record.html_url : null;
  return { sha, url };
}

export interface BranchSummary {
  name: string;
  protected: boolean;
  sha: string | null;
}

export function normalizeBranch(raw: unknown): BranchSummary {
  const record = asRecord(raw);
  const commit = asRecord(record.commit);
  return {
    name: typeof record.name === "string" ? record.name : "",
    protected: record.protected === true,
    sha: typeof commit.sha === "string" ? commit.sha : typeof record.sha === "string" ? record.sha : null,
  };
}

export interface ReleaseSummary {
  tag: string;
  name: string;
  draft: boolean;
  prerelease: boolean;
  publishedAt: string | null;
  url: string | null;
}

export function normalizeRelease(raw: unknown): ReleaseSummary {
  const record = asRecord(raw);
  const tag = typeof record.tag_name === "string" ? record.tag_name : typeof record.tag === "string" ? record.tag : "";
  return {
    tag,
    name: typeof record.name === "string" ? record.name : tag,
    draft: record.draft === true,
    prerelease: record.prerelease === true,
    publishedAt: typeof record.published_at === "string" ? record.published_at : null,
    url: typeof record.html_url === "string" ? record.html_url : null,
  };
}

export interface WorkflowRunSummary {
  id: number | null;
  name: string;
  status: string;
  conclusion: string | null;
  branch: string | null;
  event: string | null;
  createdAt: string | null;
  url: string | null;
}

export function normalizeWorkflowRun(raw: unknown): WorkflowRunSummary {
  const record = asRecord(raw);
  const id = Number(record.id);
  return {
    id: Number.isFinite(id) ? id : null,
    name: typeof record.name === "string" ? record.name : typeof record.display_title === "string" ? record.display_title : "(بدون اسم)",
    status: typeof record.status === "string" ? record.status : "",
    conclusion: typeof record.conclusion === "string" ? record.conclusion : null,
    branch: typeof record.head_branch === "string" ? record.head_branch : null,
    event: typeof record.event === "string" ? record.event : null,
    createdAt: typeof record.created_at === "string" ? record.created_at : null,
    url: typeof record.html_url === "string" ? record.html_url : null,
  };
}

export interface CodeMatch {
  path: string;
  repo: string;
  url: string | null;
}

export function normalizeCodeMatch(raw: unknown): CodeMatch {
  const record = asRecord(raw);
  const repository = asRecord(record.repository);
  return {
    path: typeof record.path === "string" ? record.path : "",
    repo: typeof repository.full_name === "string" ? repository.full_name : "",
    url: typeof record.html_url === "string" ? record.html_url : null,
  };
}

export interface DiffFile {
  filename: string;
  status: string;
  additions: number | null;
  deletions: number | null;
  patch: string;
}

export interface DiffSummary {
  aheadBy: number | null;
  files: DiffFile[];
  truncated: boolean;
}

/**
 * A comparison's files, with the patches capped. A real pull request can carry megabytes of patch,
 * and pasting all of it would bury the answer and the turn, so the budget is spent in order and the
 * result says it was cut.
 */
export function diffOf(payload: unknown, maxPatchChars = 20_000): DiffSummary {
  const record = unwrap(payload);
  const aheadBy = Number(record.ahead_by);
  const files: DiffFile[] = recordList(payload, ["files"]).map((entry) => {
    const additions = Number(entry.additions);
    const deletions = Number(entry.deletions);
    return {
      filename: typeof entry.filename === "string" ? entry.filename : "(بدون اسم)",
      status: typeof entry.status === "string" ? entry.status : "",
      additions: Number.isFinite(additions) ? additions : null,
      deletions: Number.isFinite(deletions) ? deletions : null,
      patch: typeof entry.patch === "string" ? entry.patch : "",
    };
  });
  let budget = maxPatchChars;
  let truncated = false;
  const capped = files.map((file) => {
    if (file.patch.length <= budget) {
      budget -= file.patch.length;
      return file;
    }
    const kept = file.patch.slice(0, Math.max(budget, 0));
    budget = 0;
    truncated = true;
    return { ...file, patch: kept };
  });
  return { aheadBy: Number.isFinite(aheadBy) ? aheadBy : null, files: capped, truncated };
}

/** The page a person can open for this repository, built only from a validated owner and repo. */
export function repoWebUrl(owner: string, repo: string, suffix = ""): string {
  return `https://github.com/${owner}/${repo}${suffix}`;
}

/**
 * A body cut to a readable size. An issue body, a comment or a commit message was typed by whoever
 * wrote it, so its length is not ours to trust: the answer says it was cut instead of spending the
 * whole turn on one paste.
 */
export function capText(value: unknown, max: number): { text: string; truncated: boolean } {
  const text = typeof value === "string" ? value : "";
  if (text.length <= max) return { text, truncated: false };
  return { text: text.slice(0, Math.max(max, 0)), truncated: true };
}

/** One issue as a person reads it: the text, the labels, who is on it, and whether it is a PR. */
export interface IssueDetail extends IssueSummary {
  assignee: string | null;
  labels: string[];
  body: string;
  truncated: boolean;
  isPullRequest: boolean;
}

export function issueDetailOf(payload: unknown, maxBodyChars = 20_000): IssueDetail {
  const record = unwrap(payload);
  const assignee = asRecord(record.assignee);
  const labels = Array.isArray(record.labels)
    ? record.labels
      .map((label) => (typeof label === "string" ? label : String(asRecord(label).name ?? "")))
      .filter((label) => label.length > 0)
    : [];
  const body = capText(record.body, maxBodyChars);
  return {
    ...normalizeIssue(record),
    assignee: typeof assignee.login === "string" ? assignee.login : null,
    labels,
    body: body.text,
    truncated: body.truncated,
    // GitHub answers a pull request's number from the issue endpoint too, and marks it this way.
    isPullRequest: record.pull_request !== undefined && record.pull_request !== null,
  };
}

export interface CommitSummary {
  sha: string;
  shortSha: string;
  message: string;
  author: string | null;
  date: string | null;
  url: string | null;
}

/**
 * One commit the way it reads in an answer: the short SHA, the first line of the message, who wrote
 * it and when. A commit message is free text that can run to pages (a merge, a squash), so only its
 * first line is kept.
 */
export function normalizeCommit(raw: unknown): CommitSummary {
  const record = asRecord(raw);
  const commit = asRecord(record.commit);
  const author = asRecord(commit.author);
  const sha = typeof record.sha === "string" ? record.sha : "";
  const message = typeof commit.message === "string" ? commit.message : "";
  return {
    sha,
    shortSha: sha.slice(0, 7),
    message: message.split("\n")[0].trim(),
    author: typeof author.name === "string" ? author.name : typeof author.email === "string" ? author.email : null,
    date: typeof author.date === "string" ? author.date : null,
    url: typeof record.html_url === "string" ? record.html_url : null,
  };
}

export interface CommentSummary {
  author: string | null;
  body: string;
  truncated: boolean;
  createdAt: string | null;
  url: string | null;
}

export function normalizeComment(raw: unknown): CommentSummary {
  const record = asRecord(raw);
  const user = asRecord(record.user);
  const body = typeof record.body === "string" ? record.body : "";
  return {
    author: typeof user.login === "string" ? user.login : typeof record.user === "string" ? record.user : null,
    body,
    truncated: false,
    createdAt: typeof record.created_at === "string" ? record.created_at : null,
    url: typeof record.html_url === "string" ? record.html_url : null,
  };
}

/**
 * A thread of comments, spending one budget across the whole thread in order. A thread can be long
 * enough to bury the answer, so what fits is kept, the last one is cut mid-sentence and marked, and
 * the count says how many there were in total.
 */
export function commentsOf(
  payload: unknown,
  maxChars = 20_000,
): { comments: CommentSummary[]; truncated: boolean; total: number } {
  const all = recordList(payload, ["items", "comments", "result"]).map(normalizeComment);
  const kept: CommentSummary[] = [];
  let budget = maxChars;
  let truncated = false;
  for (const comment of all) {
    if (budget <= 0) {
      truncated = true;
      break;
    }
    if (comment.body.length <= budget) {
      budget -= comment.body.length;
      kept.push(comment);
      continue;
    }
    kept.push({ ...comment, body: comment.body.slice(0, budget), truncated: true });
    budget = 0;
    truncated = true;
  }
  return { comments: kept, truncated, total: all.length };
}

/** The signed-in account: enough to answer "which one", and nothing else it happens to carry. */
export interface GithubIdentity {
  login: string | null;
  name: string | null;
  url: string | null;
}

/**
 * Who the connected account is. Deliberately only the login, the display name and the profile page:
 * the profile can also carry a private email address, and "which account am I on" does not ask for
 * that, so it never reaches the answer.
 */
export function identityOf(payload: unknown): GithubIdentity {
  const record = unwrap(payload);
  return {
    login: typeof record.login === "string" ? record.login : null,
    name: typeof record.name === "string" ? record.name : null,
    url: typeof record.html_url === "string" ? record.html_url : null,
  };
}
