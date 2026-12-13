// GitHub, called directly, with the token the person gave us for our own app.
//
// This replaces the vendor-hosted connection for GitHub. The reviewed action names stay exactly as
// they were, so no skill changed and no action was quietly dropped; what changed is who the request
// goes to. The route table below IS the allowlist: a slug that is not in it cannot be executed, and
// there is no natural-language path to a route that is not written here.
//
// Nothing here chooses a scope or a repository. The token carries the permissions of the app the
// person installed, on the repositories he ticked, and every call fails plainly when it cannot.

const GITHUB_API = "https://api.github.com";
const API_VERSION = "2022-11-28";

export type GithubMethod = "GET" | "POST" | "PUT" | "DELETE";

export interface GithubRoute {
  method: GithubMethod;
  /** Path template. `{owner}` and `{repo}` are single segments; `{path}` keeps its slashes. */
  path: string;
}

/** The reviewed GitHub actions, and the one request each one makes. */
export const GITHUB_ROUTES: Record<string, GithubRoute> = {
  GITHUB_SEARCH_REPOSITORIES: { method: "GET", path: "/search/repositories" },
  GITHUB_SEARCH_CODE: { method: "GET", path: "/search/code" },
  GITHUB_GET_THE_AUTHENTICATED_USER: { method: "GET", path: "/user" },
  GITHUB_GET_A_REPOSITORY: { method: "GET", path: "/repos/{owner}/{repo}" },
  GITHUB_GET_REPOSITORY_CONTENT: { method: "GET", path: "/repos/{owner}/{repo}/contents/{path}" },
  GITHUB_LIST_BRANCHES: { method: "GET", path: "/repos/{owner}/{repo}/branches" },
  GITHUB_LIST_COMMITS: { method: "GET", path: "/repos/{owner}/{repo}/commits" },
  GITHUB_LIST_RELEASES: { method: "GET", path: "/repos/{owner}/{repo}/releases" },
  GITHUB_LIST_REPOSITORY_ISSUES: { method: "GET", path: "/repos/{owner}/{repo}/issues" },
  GITHUB_GET_AN_ISSUE: { method: "GET", path: "/repos/{owner}/{repo}/issues/{number}" },
  GITHUB_LIST_ISSUE_COMMENTS: { method: "GET", path: "/repos/{owner}/{repo}/issues/{number}/comments" },
  GITHUB_CREATE_AN_ISSUE: { method: "POST", path: "/repos/{owner}/{repo}/issues" },
  GITHUB_CREATE_AN_ISSUE_COMMENT: { method: "POST", path: "/repos/{owner}/{repo}/issues/{number}/comments" },
  GITHUB_LIST_PULL_REQUESTS: { method: "GET", path: "/repos/{owner}/{repo}/pulls" },
  GITHUB_GET_A_PULL_REQUEST: { method: "GET", path: "/repos/{owner}/{repo}/pulls/{number}" },
  GITHUB_CREATE_A_PULL_REQUEST: { method: "POST", path: "/repos/{owner}/{repo}/pulls" },
  GITHUB_COMPARE_TWO_COMMITS: { method: "GET", path: "/repos/{owner}/{repo}/compare/{basehead}" },
  GITHUB_CREATE_OR_UPDATE_FILE_CONTENTS: { method: "PUT", path: "/repos/{owner}/{repo}/contents/{path}" },
  GITHUB_LIST_WORKFLOW_RUNS_FOR_A_REPOSITORY: { method: "GET", path: "/repos/{owner}/{repo}/actions/runs" },
};

export interface GithubRequest {
  method: GithubMethod;
  path: string;
  query: Record<string, string>;
  body?: Record<string, unknown>;
}

const NUMBER_ARG = "number";

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

/** A single path segment, encoded so a value cannot smuggle a path or a query into the request. */
function segment(value: string): string {
  return encodeURIComponent(value);
}

/** A file path: each segment encoded, the slashes kept. */
function filePath(value: string): string {
  return value.replace(/^\/+/, "").split("/").filter((part) => part.length > 0).map(segment).join("/");
}

function numberArg(args: Record<string, unknown>): string {
  const raw = args[NUMBER_ARG] ?? args.issue_number ?? args.pull_number;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? String(Math.trunc(parsed)) : "";
}

function queryOf(slug: string, args: Record<string, unknown>): Record<string, string> {
  const query: Record<string, string> = {};
  const put = (key: string, value: unknown): void => {
    const rendered = text(value);
    if (rendered) query[key] = rendered;
  };

  switch (slug) {
    case "GITHUB_SEARCH_REPOSITORIES":
    case "GITHUB_SEARCH_CODE":
      put("q", args.q);
      put("per_page", args.per_page);
      break;
    case "GITHUB_GET_REPOSITORY_CONTENT":
      put("ref", args.ref);
      break;
    case "GITHUB_LIST_REPOSITORY_ISSUES":
      put("state", args.state);
      put("per_page", args.per_page);
      break;
    case "GITHUB_LIST_PULL_REQUESTS":
      put("state", args.state);
      put("per_page", args.per_page);
      break;
    case "GITHUB_LIST_BRANCHES":
      put("per_page", args.per_page);
      if (args.protected === true) query.protected = "true";
      break;
    case "GITHUB_LIST_COMMITS":
      put("per_page", args.per_page);
      put("sha", args.sha);
      put("path", args.path);
      put("author", args.author);
      break;
    case "GITHUB_LIST_RELEASES":
    case "GITHUB_LIST_ISSUE_COMMENTS":
    case "GITHUB_COMPARE_TWO_COMMITS":
      put("per_page", args.per_page);
      break;
    case "GITHUB_LIST_WORKFLOW_RUNS_FOR_A_REPOSITORY":
      put("per_page", args.per_page);
      put("status", args.status);
      put("branch", args.branch);
      break;
    default:
      break;
  }
  return query;
}

function bodyOf(slug: string, args: Record<string, unknown>): Record<string, unknown> | undefined {
  switch (slug) {
    case "GITHUB_CREATE_AN_ISSUE": {
      const body: Record<string, unknown> = { title: text(args.title) };
      if (text(args.body)) body.body = text(args.body);
      if (Array.isArray(args.labels) && args.labels.length > 0) body.labels = args.labels;
      return body;
    }
    case "GITHUB_CREATE_AN_ISSUE_COMMENT":
      return { body: typeof args.body === "string" ? args.body : "" };
    case "GITHUB_CREATE_A_PULL_REQUEST": {
      const body: Record<string, unknown> = {
        title: text(args.title),
        head: text(args.head),
        base: text(args.base),
      };
      if (typeof args.body === "string" && args.body.trim()) body.body = args.body;
      if (args.draft === true) body.draft = true;
      return body;
    }
    case "GITHUB_CREATE_OR_UPDATE_FILE_CONTENTS": {
      const content = typeof args.content === "string" ? args.content : "";
      const body: Record<string, unknown> = {
        message: text(args.message),
        // GitHub takes the file as base64; the skill holds the text.
        content: base64Utf8(content),
      };
      if (text(args.branch)) body.branch = text(args.branch);
      return body;
    }
    default:
      return undefined;
  }
}

/** UTF-8 safe base64, since btoa alone mangles Arabic content. */
export function base64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** The request for one reviewed action, or null when the action is not one of ours. */
export function githubRequestFor(slug: string, args: Record<string, unknown>): GithubRequest | null {
  const route = GITHUB_ROUTES[slug];
  if (!route) return null;

  const owner = text(args.owner);
  const repo = text(args.repo);
  const needsRepo = route.path.includes("{owner}");
  if (needsRepo && (!owner || !repo)) return null;

  let path = route.path
    .replace("{owner}", segment(owner))
    .replace("{repo}", segment(repo));

  if (path.includes("{path}")) {
    const file = filePath(text(args.path));
    if (!file) return null;
    path = path.replace("{path}", file);
  }
  if (path.includes("{number}")) {
    const number = numberArg(args);
    if (!number) return null;
    path = path.replace("{number}", number);
  }
  if (path.includes("{basehead}")) {
    const basehead = text(args.basehead);
    if (!basehead) return null;
    path = path.replace("{basehead}", segment(basehead));
  }

  const request: GithubRequest = { method: route.method, path, query: queryOf(slug, args) };
  const body = bodyOf(slug, args);
  if (body) request.body = body;
  return request;
}

/** Which reviewed action a method and path belong to. Used to read the route table back in tests. */
export function slugForCall(method: string, pathname: string): string | null {
  const upper = method.toUpperCase();
  for (const [slug, route] of Object.entries(GITHUB_ROUTES)) {
    if (route.method !== upper) continue;
    const pattern = route.path
      .split("/")
      .map((part) => (/^\{[a-z]+\}$/.test(part) ? (part === "{path}" ? ".+" : "[^/]+") : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
      .join("/");
    if (new RegExp(`^${pattern}$`).test(pathname)) return slug;
  }
  return null;
}

export type GithubRestOutcome =
  | { ok: true; result: unknown }
  | { ok: false; unavailable: "tool_not_allowed" | "tool_failed" };

function headersFor(token: string, withBody: boolean): Record<string, string> {
  return {
    accept: "application/vnd.github+json",
    authorization: `Bearer ${token}`,
    "x-github-api-version": API_VERSION,
    ...(withBody ? { "content-type": "application/json" } : {}),
  };
}

async function call(token: string, request: GithubRequest, overrideBody?: Record<string, unknown>): Promise<Response> {
  const url = new URL(`${GITHUB_API}${request.path}`);
  for (const [key, value] of Object.entries(request.query)) url.searchParams.set(key, value);
  const body = overrideBody ?? request.body;
  return await fetch(url.toString(), {
    method: request.method,
    headers: headersFor(token, body !== undefined),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/**
 * Runs one reviewed action against GitHub with the person's token.
 *
 * An update to an existing file needs the file's blob sha, which the skill does not carry, so it is
 * read first and only for this one action. A read that fails is a plain failure; nothing here
 * retries with more permission or another account.
 */
export async function runGithubRest(
  token: string,
  slug: string,
  args: Record<string, unknown>,
): Promise<GithubRestOutcome> {
  const request = githubRequestFor(slug, args);
  if (!request) return { ok: false, unavailable: "tool_not_allowed" };
  if (!token.trim()) return { ok: false, unavailable: "tool_failed" };

  let body = request.body;
  if (slug === "GITHUB_CREATE_OR_UPDATE_FILE_CONTENTS" && body) {
    const branch = typeof body.branch === "string" ? body.branch : "";
    const lookup = await call(token, {
      method: "GET",
      path: request.path,
      query: branch ? { ref: branch } : {},
    });
    if (lookup.ok) {
      const existing = await lookup.json().catch(() => null) as Record<string, unknown> | null;
      if (existing && typeof existing.sha === "string" && existing.sha) body = { ...body, sha: existing.sha };
    }
  }

  const response = await call(token, request, body);
  if (!response.ok) return { ok: false, unavailable: "tool_failed" };
  if (response.status === 204) return { ok: true, result: {} };
  const parsed = await response.json().catch(() => null);
  return { ok: true, result: parsed ?? {} };
}

type RpcClient = { rpc?: (name: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

export interface StoredGithubConnection {
  connected: boolean;
  login: string;
  accessToken: string;
  installationId: string | null;
}

/** The stored connection for one person, token included. Server-side only. */
export async function readGithubConnection(
  supabase: RpcClient | null | undefined,
  userId: string,
): Promise<{ ok: true; connection: StoredGithubConnection } | { ok: false; unavailable: "not_connected" | "no_connection_service" }> {
  if (!supabase?.rpc) return { ok: false, unavailable: "no_connection_service" };
  if (!userId.trim()) return { ok: false, unavailable: "not_connected" };
  try {
    const { data, error } = await supabase.rpc("suly_github_connection_read", { p_user_id: userId });
    if (error) return { ok: false, unavailable: "not_connected" };
    const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null | undefined;
    if (!row || row.connected !== true) return { ok: false, unavailable: "not_connected" };
    const accessToken = typeof row.access_token === "string" ? row.access_token : "";
    if (!accessToken) return { ok: false, unavailable: "not_connected" };
    return {
      ok: true,
      connection: {
        connected: true,
        login: typeof row.login === "string" ? row.login : "",
        accessToken,
        installationId: typeof row.installation_id === "string" && row.installation_id ? row.installation_id : null,
      },
    };
  } catch {
    return { ok: false, unavailable: "no_connection_service" };
  }
}
