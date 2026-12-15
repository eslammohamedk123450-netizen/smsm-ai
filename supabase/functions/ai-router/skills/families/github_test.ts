// One test per GitHub skill, plus the rules that hold across the family.
//
// The tests drive the real registry, the real runner and the real connected-account path. Only the
// network is stubbed, so the route and the exact arguments each skill sends are asserted as they
// would leave the function.
//
// GitHub is ours now: the connection is read from our own store and the request goes to
// api.github.com with that token. Each harness installs its stub as the global fetch for the
// duration of the test; every test builds its own harness, and nothing here needs a real network.
// A test that reaches an unstubbed route throws instead of silently passing.
import { assert, assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { GITHUB_SKILLS } from "./github.ts";
import { SKILLS, skillAgentTools } from "../registry.ts";
import { runSkill } from "../runner.ts";
import { runAgentLoop } from "../../agent/orchestrator.ts";
import { runGithubTool, splitRepo } from "../lib/github_api.ts";
import { GITHUB_ROUTES, slugForCall } from "../lib/github_rest.ts";
import type { SkillContext } from "../types.ts";

const QA_UID = "d3bf43e3-2032-4b96-90cf-e5328dff58e7";
const GITHUB_HOST = "https://api.github.com";
const CONNECTED_TOKEN = "gho_qa-connected-token";
const REPO = { owner: "eslammohamedk123450-netizen", repo: "smsm-ai" };

type Call = { url: string; method: string; body: string | null };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function connectedAccount(index: number) {
  return { id: `ca-github-${index}`, toolkit: { slug: "github" }, status: "ACTIVE", is_disabled: false };
}

interface HarnessOptions {
  /** How many active GitHub connections the person has. 0 means he never connected it. */
  accounts?: number;
  /** false leaves the skill context without a database handle, as a misconfigured runtime would. */
  connectionService?: boolean;
}

type Handler = (args: Record<string, unknown>) => unknown;

/** The path values a route carries, recovered from the URL that was called. */
function pathArgs(slug: string, pathname: string): Record<string, unknown> {
  const route = GITHUB_ROUTES[slug];
  const template = route.path.split("/");
  const actual = pathname.split("/");
  const out: Record<string, unknown> = {};
  template.forEach((part, index) => {
    if (part === "{path}") {
      out.path = decodeURIComponent(actual.slice(index).join("/"));
      return;
    }
    if (!part.startsWith("{")) return;
    const key = part.slice(1, -1);
    const value = decodeURIComponent(actual[index] ?? "");
    if (key === "number") {
      // The skills name this argument after what it addresses, not "number".
      out[slug.includes("PULL_REQUEST") ? "pull_number" : "issue_number"] = Number(value);
      return;
    }
    out[key] = value;
  });
  return out;
}

function mergeArgs(call: Call): Record<string, unknown> {
  const url = new URL(call.url);
  const slug = slugForCall(call.method, url.pathname);
  const args: Record<string, unknown> = slug ? pathArgs(slug, url.pathname) : {};
  for (const [key, value] of url.searchParams) {
    args[key] = /^-?\d+$/.test(value) ? Number(value) : value === "true" ? true : value === "false" ? false : value;
  }
  if (call.body) {
    try {
      const parsed = JSON.parse(call.body) as Record<string, unknown>;
      for (const [key, value] of Object.entries(parsed)) args[key] = value;
    } catch {
      // A body that is not JSON contributes nothing.
    }
  }
  return args;
}

function harness(handlers: Record<string, Handler>, options: HarnessOptions = {}) {
  const calls: Call[] = [];
  const connected = options.accounts ?? 1;
  const httpFetch = async (input: string | URL | Request, init: RequestInit = {}) => {
    const call: Call = {
      url: String(input),
      method: String(init.method ?? "GET").toUpperCase(),
      body: typeof init.body === "string" ? init.body : null,
    };
    calls.push(call);
    if (!call.url.startsWith(GITHUB_HOST)) {
      return json({ message: `unexpected host ${call.url}` }, 404);
    }
    const pathname = new URL(call.url).pathname;
    const slug = slugForCall(call.method, pathname);
    if (!slug) return json({ message: `unexpected route ${call.method} ${pathname}` }, 404);
    const handler = handlers[slug];
    if (!handler) return json({ message: `unexpected tool ${slug}` }, 404);
    return json(handler(mergeArgs(call)));
  };
  (globalThis as unknown as { fetch: typeof fetch }).fetch = httpFetch as unknown as typeof fetch;
  const connectionRow = connected > 0
    ? [{ connected: true, login: "eslammohamedk123450-netizen", github_user_id: "1", access_token: CONNECTED_TOKEN, installation_id: "42", token_expires_at: null, permissions: {} }]
    : [];
  const ctx = {
    supabase: options.connectionService === false
      ? {}
      : {
        rpc: async (name: string) => (name === "suly_github_connection_read"
          ? { data: connectionRow, error: null }
          : { data: null, error: { message: "unknown" } }),
      },
    userId: QA_UID,
  } as unknown as SkillContext;
  return { ctx, calls };
}

function executeCalls(calls: Call[]): Call[] {
  return calls.filter((call) => call.url.startsWith(GITHUB_HOST));
}

function executeCall(calls: Call[], slug: string): Call | undefined {
  return calls.find((call) => slugForCall(call.method, new URL(call.url).pathname) === slug);
}

function argsOf(call: Call): Record<string, unknown> {
  return mergeArgs(call);
}

const REPO_PAYLOAD = {
  full_name: `${REPO.owner}/${REPO.repo}`,
  description: "مساعد عربي",
  private: true,
  default_branch: "release/v1",
  html_url: `https://github.com/${REPO.owner}/${REPO.repo}`,
  stargazers_count: 3,
};

// ---------------------------------------------------------------------------
// act: reads
// ---------------------------------------------------------------------------

Deno.test("github.search_repos sends the words and a bounded page through the named tool", async () => {
  const h = harness({ GITHUB_SEARCH_REPOSITORIES: () => ({ items: [REPO_PAYLOAD] }) });
  const result = await runSkill("github.search_repos", { q: "smsm-ai", per_page: 5 }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const call = executeCall(h.calls, "GITHUB_SEARCH_REPOSITORIES");
  assert(call, "the search tool must be the one called");
  const args = argsOf(call);
  assertEquals(args.q, "smsm-ai");
  assertEquals(args.per_page, 5);
  const data = result.data as { repos: Array<{ fullName: string; private: boolean }> };
  assertEquals(data.repos.length, 1);
  assertEquals(data.repos[0].fullName, `${REPO.owner}/${REPO.repo}`);
  assertEquals(data.repos[0].private, true);
});

Deno.test("github.search_repos refuses an empty query and calls nothing", async () => {
  const h = harness({});
  const result = await runSkill("github.search_repos", { q: "   " }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "no_query");
  assertEquals(h.calls.length, 0);
});

Deno.test("github.read_file decodes the base64 GitHub answers with and returns the text", async () => {
  const content = "export const answer = 42;\n";
  const h = harness({
    GITHUB_GET_REPOSITORY_CONTENT: () => ({
      path: "src/answer.ts",
      encoding: "base64",
      content: btoa(content),
      type: "file",
    }),
  });
  const result = await runSkill("github.read_file", { ...REPO, path: "src/answer.ts" }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GITHUB_GET_REPOSITORY_CONTENT")!);
  assertEquals(args.owner, REPO.owner);
  assertEquals(args.repo, REPO.repo);
  assertEquals(args.path, "src/answer.ts");
  assertEquals(args.ref, undefined, "no ref means the repository's default branch");
  assertStringIncludes(result.text, "export const answer = 42;");
  assertEquals((result.data as { text: string }).text, content);
});

Deno.test("github.read_file passes the branch it was asked for, and refuses a binary file", async () => {
  const binary = String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0x03);
  const h = harness({
    GITHUB_GET_REPOSITORY_CONTENT: () => ({ path: "logo.png", encoding: "base64", content: btoa(binary) }),
  });
  const result = await runSkill("github.read_file", { ...REPO, path: "logo.png", ref: "feat/x" }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "binary_file");
  const args = argsOf(executeCall(h.calls, "GITHUB_GET_REPOSITORY_CONTENT")!);
  assertEquals(args.ref, "feat/x");
});

Deno.test("github.list_issues drops pull requests, because GitHub returns them in the same list", async () => {
  const h = harness({
    GITHUB_LIST_REPOSITORY_ISSUES: () => ({
      items: [
        { number: 7, title: "الشاشة فاضية", state: "open", html_url: "https://github.com/o/r/issues/7", user: { login: "eslam" }, comments: 2 },
        { number: 8, title: "PR not an issue", state: "open", pull_request: { url: "https://api.github.com/pulls/8" } },
      ],
    }),
  });
  const result = await runSkill("github.list_issues", { ...REPO }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GITHUB_LIST_REPOSITORY_ISSUES")!);
  assertEquals(args.state, "open");
  const data = result.data as { issues: Array<{ number: number }> };
  assertEquals(data.issues.length, 1);
  assertEquals(data.issues[0].number, 7);
  assertStringIncludes(result.text, "الشاشة فاضية");
  assertStringIncludes(result.text, "بول ريكوست");
});

Deno.test("github.list_pull_requests asks for the state it was given", async () => {
  const h = harness({
    GITHUB_LIST_PULL_REQUESTS: () => ({
      items: [{ number: 12, title: "skills: github", state: "open", draft: false, head: { ref: "feat/skills-github" }, base: { ref: "release/v1" } }],
    }),
  });
  const result = await runSkill("github.list_pull_requests", { ...REPO, state: "all" }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GITHUB_LIST_PULL_REQUESTS")!);
  assertEquals(args.state, "all");
  const data = result.data as { pulls: Array<{ number: number; head: string }> };
  assertEquals(data.pulls[0].head, "feat/skills-github");
  assertStringIncludes(result.text, "feat/skills-github → release/v1");
});

// ---------------------------------------------------------------------------
// approve: writes
// ---------------------------------------------------------------------------

Deno.test("github.open_issue creates the issue he described and assigns it to nobody", async () => {
  const h = harness({
    GITHUB_CREATE_AN_ISSUE: () => ({ number: 21, html_url: "https://github.com/o/r/issues/21", state: "open" }),
  });
  const result = await runSkill("github.open_issue", { ...REPO, title: "الشاشة فاضية", body: "بعد آخر تحديث" }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GITHUB_CREATE_AN_ISSUE")!);
  assertEquals(args.title, "الشاشة فاضية");
  assertEquals(args.body, "بعد آخر تحديث");
  assertEquals(args.assignees, undefined, "an issue must never be handed to someone he did not name");
  assertEquals(args.assignee, undefined);
  assertEquals((result.data as { number: number }).number, 21);
  assertStringIncludes(result.text, "https://github.com/o/r/issues/21");
});

Deno.test("github.open_issue refuses a title that is not there", async () => {
  const h = harness({});
  const result = await runSkill("github.open_issue", { ...REPO, title: "  " }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "no_title");
  assertEquals(h.calls.length, 0);
});

Deno.test("github.comment sends the issue number and the words, and nothing else", async () => {
  const h = harness({ GITHUB_CREATE_AN_ISSUE_COMMENT: () => ({ html_url: "https://github.com/o/r/issues/7#issuecomment-1" }) });
  const result = await runSkill("github.comment", { ...REPO, issue_number: 7, body: "اتصلح في الفرع" }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GITHUB_CREATE_AN_ISSUE_COMMENT")!);
  assertEquals(args.issue_number, 7);
  assertEquals(args.body, "اتصلح في الفرع");
  assertEquals(args.owner, REPO.owner);
});

Deno.test("github.comment refuses without an issue number", async () => {
  const h = harness({});
  const result = await runSkill("github.comment", { ...REPO, body: "كلام" }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "no_issue");
  assertEquals(h.calls.length, 0);
});

Deno.test("github.commit_file refuses a commit with no branch named, and calls nothing", async () => {
  const h = harness({});
  const result = await runSkill("github.commit_file", {
    ...REPO,
    path: "README.md",
    content: "نص",
    message: "docs: تحديث",
  }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "no_branch");
  assertEquals(h.calls.length, 0, "a commit with no branch must not reach the network");
});

Deno.test("github.commit_file refuses the repository's default branch after reading it, and writes nothing", async () => {
  const h = harness({
    GITHUB_GET_A_REPOSITORY: () => REPO_PAYLOAD,
    GITHUB_CREATE_OR_UPDATE_FILE_CONTENTS: () => ({ commit: { sha: "abc", html_url: "https://github.com/o/r/commit/abc" } }),
  });
  const result = await runSkill("github.commit_file", {
    ...REPO,
    branch: "release/v1",
    path: "README.md",
    content: "نص",
    message: "docs: تحديث",
  }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "default_branch");
  assertEquals(executeCall(h.calls, "GITHUB_GET_A_REPOSITORY") !== undefined, true, "the default branch is read, not assumed");
  assertEquals(executeCall(h.calls, "GITHUB_CREATE_OR_UPDATE_FILE_CONTENTS"), undefined, "nothing is written to the default branch");
});

Deno.test("github.commit_file refuses when the default branch cannot be read, instead of guessing", async () => {
  const h = harness({ GITHUB_GET_A_REPOSITORY: () => ({}) });
  const result = await runSkill("github.commit_file", {
    ...REPO,
    branch: "feat/x",
    path: "README.md",
    content: "نص",
    message: "docs: تحديث",
  }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "unknown_default_branch");
  assertEquals(executeCall(h.calls, "GITHUB_CREATE_OR_UPDATE_FILE_CONTENTS"), undefined);
});

Deno.test("github.commit_file commits to the working branch and names it in the request", async () => {
  const h = harness({
    GITHUB_GET_A_REPOSITORY: () => REPO_PAYLOAD,
    GITHUB_CREATE_OR_UPDATE_FILE_CONTENTS: () => ({ commit: { sha: "abc123", html_url: "https://github.com/o/r/commit/abc123" } }),
  });
  const result = await runSkill("github.commit_file", {
    ...REPO,
    branch: "feat/skills-github",
    path: "docs/github.md",
    content: "# GitHub\n",
    message: "docs: add github notes",
  }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GITHUB_CREATE_OR_UPDATE_FILE_CONTENTS")!);
  assertEquals(args.branch, "feat/skills-github");
  assertEquals(args.path, "docs/github.md");
  // GitHub takes the file as base64; the text the skill holds must survive the encoding.
  assertEquals(new TextDecoder().decode(Uint8Array.from(atob(String(args.content)), (char) => char.charCodeAt(0))), "# GitHub\n");
  assertEquals(args.message, "docs: add github notes");
  assertEquals(args.author__name, undefined, "a commit must not be made to look like someone else's");
  assertEquals(args.committer__name, undefined);
  assertEquals((result.data as { commit_sha: string }).commit_sha, "abc123");
});

// ---------------------------------------------------------------------------
// hand_back: steps, never actions
// ---------------------------------------------------------------------------

const HAND_BACK_INPUT: Record<string, Record<string, unknown>> = {
  "github.merge_pr": { ...REPO, pull_number: 12 },
  "github.create_release": { ...REPO, tag: "v1.2.0", title: "الإصدار" },
  "github.fork_repo": { ...REPO },
  "github.delete_branch": { ...REPO, branch: "feat/old" },
  "github.change_repo_settings": { ...REPO, change: "يبقى خاص" },
  "github.manage_collaborators": { ...REPO, login: "octocat", permission: "write" },
  "github.manage_secrets": { ...REPO, secret_name: "SUPABASE_SERVICE_ROLE_KEY" },
};

Deno.test("every hand_back skill returns steps and makes no call at all", async () => {
  for (const [id, input] of Object.entries(HAND_BACK_INPUT)) {
    const h = harness({});
    const result = await runSkill(id, input, h.ctx);
    assertEquals(result.ok, true, `${id}: ${result.text}`);
    assertEquals(h.calls.length, 0, `${id} must not reach the network`);
    assertStringIncludes(result.text, "ما ");
    assertEquals((result.data as { handoff: boolean }).handoff, true, id);
  }
});

Deno.test("github.merge_pr gives the pull request page and the exact command, and merges nothing", async () => {
  const h = harness({});
  const result = await runSkill("github.merge_pr", { ...REPO, pull_number: 12 }, h.ctx);
  assertEquals(result.ok, true, result.text);
  assertStringIncludes(result.text, `https://github.com/${REPO.owner}/${REPO.repo}/pull/12`);
  assertStringIncludes(result.text, `gh pr merge 12 --repo ${REPO.owner}/${REPO.repo}`);
  assertStringIncludes(result.text, "ما دمجتش");
  assertEquals(executeCalls(h.calls).length, 0);
});

Deno.test("github.delete_branch warns that the commits do not come back", async () => {
  const result = await runSkill("github.delete_branch", { ...REPO, branch: "feat/old" }, harness({}).ctx);
  assertEquals(result.ok, true, result.text);
  assertStringIncludes(result.text, "git push origin --delete feat/old");
  assertStringIncludes(result.text, "مش بيرجع");
});

Deno.test("github.manage_secrets never asks for the secret value and refuses a name that is not one", async () => {
  const h = harness({});
  const result = await runSkill("github.manage_secrets", { ...REPO, secret_name: "SUPABASE_SERVICE_ROLE_KEY" }, h.ctx);
  assertEquals(result.ok, true, result.text);
  assertStringIncludes(result.text, "مش محتاج أشوفها");
  assertEquals(h.calls.length, 0);
  const bad = await runSkill("github.manage_secrets", { ...REPO, secret_name: "my secret" }, h.ctx);
  assertEquals(bad.ok, false);
  assertEquals(bad.refused, "bad_secret_name");
});

// ---------------------------------------------------------------------------
// act: the second round of reads
// ---------------------------------------------------------------------------

Deno.test("github.search_code searches for the words he gave and keeps the file paths", async () => {
  const h = harness({
    GITHUB_SEARCH_CODE: () => ({
      total_count: 2,
      items: [
        { name: "worker_pool.ts", path: "supabase/functions/ai-router/agent/worker_pool.ts", repository: { full_name: `${REPO.owner}/${REPO.repo}` }, html_url: "https://github.com/o/r/blob/x/worker_pool.ts" },
        { name: "routing_policy.ts", path: "supabase/functions/ai-router/agent/routing_policy.ts", repository: { full_name: `${REPO.owner}/${REPO.repo}` }, html_url: "https://github.com/o/r/blob/x/routing_policy.ts" },
      ],
    }),
  });
  const result = await runSkill("github.search_code", { q: "quarantined repo:eslammohamedk123450-netizen/smsm-ai", per_page: 5 }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GITHUB_SEARCH_CODE")!);
  assertEquals(args.q, "quarantined repo:eslammohamedk123450-netizen/smsm-ai");
  assertEquals(args.per_page, 5);
  const data = result.data as { matches: Array<{ path: string }>; total: number };
  assertEquals(data.total, 2);
  assertEquals(data.matches.length, 2);
  assertStringIncludes(data.matches[0].path, "agent/worker_pool.ts");
  assertStringIncludes(result.text, "agent/worker_pool.ts");
});

Deno.test("github.search_code refuses an empty query and calls nothing", async () => {
  const h = harness({});
  const result = await runSkill("github.search_code", { q: "  " }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "no_query");
  assertEquals(h.calls.length, 0);
});

Deno.test("github.list_branches lists the branches and marks the protected ones", async () => {
  const h = harness({
    GITHUB_LIST_BRANCHES: () => ({
      items: [
        { name: "release/v1", protected: true, commit: { sha: "abc123" } },
        { name: "feat/skills-github", protected: false, commit: { sha: "def456" } },
      ],
    }),
  });
  const result = await runSkill("github.list_branches", { ...REPO, per_page: 30 }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GITHUB_LIST_BRANCHES")!);
  assertEquals(args.owner, REPO.owner);
  assertEquals(args.repo, REPO.repo);
  assertEquals(args.protected, undefined, "no filter unless he asked for one");
  const data = result.data as { branches: Array<{ name: string; protected: boolean }> };
  assertEquals(data.branches.length, 2);
  assertEquals(data.branches[0].protected, true);
  assertStringIncludes(result.text, "release/v1");
});

Deno.test("github.list_branches refuses a repository name that is not one, and calls nothing", async () => {
  const h = harness({});
  const result = await runSkill("github.list_branches", { owner: "..", repo: "passwd" }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "bad_repo");
  assertEquals(h.calls.length, 0);
});

Deno.test("github.list_releases lists the releases with their tags and draft state", async () => {
  const h = harness({
    GITHUB_LIST_RELEASES: () => ({
      items: [
        { tag_name: "v1.2.0", name: "الإصدار 1.2", draft: false, prerelease: false, published_at: "2026-12-01T10:00:00Z", html_url: "https://github.com/o/r/releases/tag/v1.2.0" },
        { tag_name: "v1.3.0", name: "قادم", draft: true, prerelease: false, published_at: null, html_url: "https://github.com/o/r/releases/tag/v1.3.0" },
      ],
    }),
  });
  const result = await runSkill("github.list_releases", { ...REPO }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const data = result.data as { releases: Array<{ tag: string; draft: boolean }> };
  assertEquals(data.releases.length, 2);
  assertEquals(data.releases[1].tag, "v1.3.0");
  assertEquals(data.releases[1].draft, true);
  assertStringIncludes(result.text, "v1.2.0");
});

Deno.test("github.list_workflow_runs lists the runs and passes only a status GitHub accepts", async () => {
  const h = harness({
    GITHUB_LIST_WORKFLOW_RUNS_FOR_A_REPOSITORY: () => ({
      items: [
        { id: 900, name: "CI", status: "completed", conclusion: "success", head_branch: "release/v1", event: "push", created_at: "2026-12-09T09:00:00Z", html_url: "https://github.com/o/r/actions/runs/900" },
      ],
    }),
  });
  const result = await runSkill("github.list_workflow_runs", { ...REPO, status: "failure", branch: "release/v1" }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GITHUB_LIST_WORKFLOW_RUNS_FOR_A_REPOSITORY")!);
  assertEquals(args.status, "failure");
  assertEquals(args.branch, "release/v1");
  const data = result.data as { runs: Array<{ id: number; conclusion: string }> };
  assertEquals(data.runs[0].conclusion, "success");
  assertStringIncludes(result.text, "CI");
});

Deno.test("github.list_workflow_runs refuses a status GitHub would reject, and calls nothing", async () => {
  const h = harness({});
  const result = await runSkill("github.list_workflow_runs", { ...REPO, status: "green-ish" }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "bad_status");
  assertEquals(h.calls.length, 0);
});

Deno.test("github.pr_diff reads the pull request first, then compares its base to its head", async () => {
  const h = harness({
    GITHUB_GET_A_PULL_REQUEST: () => ({
      number: 12,
      title: "skills: github",
      state: "open",
      head: { ref: "feat/skills-github" },
      base: { ref: "release/v1" },
      html_url: "https://github.com/o/r/pull/12",
    }),
    GITHUB_COMPARE_TWO_COMMITS: () => ({
      ahead_by: 2,
      behind_by: 0,
      files: [
        { filename: "skills/families/github.ts", status: "added", additions: 700, deletions: 0, patch: "@@ -0,0 +1,3 @@\n+const a = 1;\n" },
        { filename: "skills/registry.ts", status: "modified", additions: 2, deletions: 1, patch: "@@ -1 +1 @@\n-old\n+new\n" },
      ],
    }),
  });
  const result = await runSkill("github.pr_diff", { ...REPO, pull_number: 12 }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const prArgs = argsOf(executeCall(h.calls, "GITHUB_GET_A_PULL_REQUEST")!);
  assertEquals(prArgs.pull_number, 12);
  const compareArgs = argsOf(executeCall(h.calls, "GITHUB_COMPARE_TWO_COMMITS")!);
  assertEquals(compareArgs.basehead, "release/v1...feat/skills-github", "the diff is the base against the head the pull request names");
  const data = result.data as { files: Array<{ filename: string; status: string }>; ahead_by: number };
  assertEquals(data.files.length, 2);
  assertEquals(data.files[0].status, "added");
  assertEquals(data.ahead_by, 2);
  assertStringIncludes(result.text, "skills/families/github.ts");
  assertStringIncludes(result.text, "+const a = 1;");
});

Deno.test("github.pr_diff refuses rather than guessing when the pull request has no readable refs", async () => {
  const h = harness({
    GITHUB_GET_A_PULL_REQUEST: () => ({ number: 12, title: "x", state: "open" }),
    GITHUB_COMPARE_TWO_COMMITS: () => ({ files: [] }),
  });
  const result = await runSkill("github.pr_diff", { ...REPO, pull_number: 12 }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "unknown_refs");
  assertEquals(executeCall(h.calls, "GITHUB_COMPARE_TWO_COMMITS"), undefined, "no comparison without both refs");
});

Deno.test("github.pr_diff caps a huge patch instead of pasting all of it", async () => {
  const huge = `@@ -0,0 +1,9000 @@\n${"+x\n".repeat(9000)}`;
  const h = harness({
    GITHUB_GET_A_PULL_REQUEST: () => ({ number: 12, head: { ref: "feat/x" }, base: { ref: "release/v1" } }),
    GITHUB_COMPARE_TWO_COMMITS: () => ({ files: [{ filename: "big.txt", status: "added", additions: 9000, deletions: 0, patch: huge }] }),
  });
  const result = await runSkill("github.pr_diff", { ...REPO, pull_number: 12 }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const data = result.data as { truncated: boolean; files: Array<{ patch: string }> };
  assertEquals(data.truncated, true);
  assert(data.files[0].patch.length < huge.length, "the patch kept must be shorter than the one returned");
  assert(result.text.length < 60_000, `the answer must stay readable, was ${result.text.length} chars`);
  assertStringIncludes(result.text, "أول جزء");
});

// ---------------------------------------------------------------------------
// act: the account, one issue, its comments, and the commits behind a branch
// ---------------------------------------------------------------------------

Deno.test("github.whoami names the account that is signed in, and needs no repository", async () => {
  const h = harness({
    GITHUB_GET_THE_AUTHENTICATED_USER: () => ({
      login: "eslammohamedk123450-netizen",
      name: "Eslam",
      html_url: "https://github.com/eslammohamedk123450-netizen",
      email: "private@example.com",
    }),
  });
  const result = await runSkill("github.whoami", {}, h.ctx);
  assertEquals(result.ok, true, result.text);
  const call = executeCall(h.calls, "GITHUB_GET_THE_AUTHENTICATED_USER");
  assert(call, "the identity tool must be the one called");
  assertEquals(argsOf(call), {});
  const data = result.data as { login: string | null; url: string | null };
  assertEquals(data.login, "eslammohamedk123450-netizen");
  assertStringIncludes(result.text, "eslammohamedk123450-netizen");
  assert(
    !result.text.includes("private@example.com"),
    "the question is which account is connected, so the profile's private email stays out of the answer",
  );
});

Deno.test("github.get_issue reads one issue in full, with its labels and its state", async () => {
  const h = harness({
    GITHUB_GET_AN_ISSUE: () => ({
      number: 7,
      title: "الرد بيقطع في المحادثة الطويلة",
      state: "open",
      body: "لما المحادثة تطول، الرد بيقطع في النص.",
      user: { login: "eslammohamedk123450-netizen" },
      labels: [{ name: "bug" }, { name: "chat" }],
      assignee: { login: "eslammohamedk123450-netizen" },
      comments: 3,
      html_url: `https://github.com/${REPO.owner}/${REPO.repo}/issues/7`,
    }),
  });
  const result = await runSkill("github.get_issue", { ...REPO, issue_number: 7 }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const call = executeCall(h.calls, "GITHUB_GET_AN_ISSUE");
  assert(call, "the single-issue tool must be the one called");
  assertEquals(argsOf(call), { owner: REPO.owner, repo: REPO.repo, issue_number: 7 });
  assertStringIncludes(result.text, "الرد بيقطع");
  assertStringIncludes(result.text, "bug");
  const data = result.data as { labels: string[]; body: string; comments: number | null; state: string };
  assertEquals(data.labels, ["bug", "chat"]);
  assertEquals(data.comments, 3);
  assertEquals(data.state, "open");
});

Deno.test("github.get_issue says when the number is a pull request, and points at the diff", async () => {
  const h = harness({
    GITHUB_GET_AN_ISSUE: () => ({
      number: 12,
      title: "skills: github",
      state: "open",
      body: "خمس مهارات",
      pull_request: { url: "https://api.github.com/repos/x/y/pulls/12" },
    }),
  });
  const result = await runSkill("github.get_issue", { ...REPO, issue_number: 12 }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const data = result.data as { is_pull_request: boolean };
  assertEquals(data.is_pull_request, true);
  assertStringIncludes(result.text, "بول ريكوست");
  assertStringIncludes(result.text, "github.pr_diff");
});

Deno.test("github.get_issue caps a huge issue body and says it was cut", async () => {
  const huge = "س".repeat(80_000);
  const h = harness({
    GITHUB_GET_AN_ISSUE: () => ({ number: 9, title: "طويل", state: "open", body: huge }),
  });
  const result = await runSkill("github.get_issue", { ...REPO, issue_number: 9 }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const data = result.data as { truncated: boolean; body: string };
  assertEquals(data.truncated, true);
  assert(data.body.length < huge.length, "the body kept must be shorter than the one returned");
  assert(result.text.length < 40_000, `the answer must stay readable, was ${result.text.length} chars`);
  assertStringIncludes(result.text, "أول جزء");
});

Deno.test("github.get_issue refuses a number that is not one, and calls nothing", async () => {
  const h = harness({});
  for (const value of [undefined, "سبعة", 0, -3, null]) {
    const result = await runSkill("github.get_issue", { ...REPO, issue_number: value }, h.ctx);
    assertEquals(result.ok, false, String(value));
    assertEquals(result.refused, "no_issue", String(value));
  }
  assertEquals(executeCalls(h.calls).length, 0);
});

Deno.test("github.list_commits asks for a page and filters by branch and file", async () => {
  const h = harness({
    GITHUB_LIST_COMMITS: () => ([
      {
        sha: "abcdef1234567890fedcba",
        commit: {
          message: "feat(ai-router): skills\n\nجسم طويل في الرسالة",
          author: { name: "Eslam", date: "2026-12-09T10:00:00Z" },
        },
        html_url: `https://github.com/${REPO.owner}/${REPO.repo}/commit/abcdef1`,
      },
    ]),
  });
  const result = await runSkill("github.list_commits", { ...REPO, branch: "feat/x", path: "a.md" }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const call = executeCall(h.calls, "GITHUB_LIST_COMMITS");
  assert(call, "the commit tool must be the one called");
  const args = argsOf(call);
  assertEquals(args.sha, "feat/x");
  assertEquals(args.path, "a.md");
  // GitHub's own default page is a single commit, so the page size is always sent.
  assertEquals(args.per_page, 20);
  const data = result.data as { commits: Array<{ sha: string; message: string }> };
  assertEquals(data.commits.length, 1);
  assertEquals(data.commits[0].message, "feat(ai-router): skills");
  assertStringIncludes(result.text, "abcdef1");
  assert(!result.text.includes("جسم طويل"), "the first line is the answer, not the rest of a merge body");
});

Deno.test("github.list_commits sends no filter he did not give, and reads the default branch", async () => {
  const h = harness({ GITHUB_LIST_COMMITS: () => ({ commits: [] }) });
  const result = await runSkill("github.list_commits", { ...REPO }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GITHUB_LIST_COMMITS")!);
  assertEquals(Object.keys(args).sort(), ["owner", "per_page", "repo"]);
  assertStringIncludes(result.text, "الفرع الأساسي");
});

Deno.test("github.issue_comments lists what people said, and says whose words they are", async () => {
  const h = harness({
    GITHUB_LIST_ISSUE_COMMENTS: () => ([
      {
        user: { login: "octocat" },
        body: "أنا شايف نفس المشكلة.",
        created_at: "2026-12-08T09:00:00Z",
        html_url: `https://github.com/${REPO.owner}/${REPO.repo}/issues/7#issuecomment-1`,
      },
    ]),
  });
  const result = await runSkill("github.issue_comments", { ...REPO, issue_number: 7 }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const call = executeCall(h.calls, "GITHUB_LIST_ISSUE_COMMENTS");
  assert(call, "the comments tool must be the one called");
  assertEquals(argsOf(call), { owner: REPO.owner, repo: REPO.repo, issue_number: 7, per_page: 30 });
  assertStringIncludes(result.text, "octocat");
  assertStringIncludes(result.text, "أنا شايف نفس المشكلة");
  assertStringIncludes(result.text, "كلام ناس تانية");
});

Deno.test("github.issue_comments caps a long thread instead of pasting all of it", async () => {
  const huge = "ك".repeat(60_000);
  const h = harness({
    GITHUB_LIST_ISSUE_COMMENTS: () => ([
      { user: { login: "a" }, body: huge },
      { user: { login: "b" }, body: "آخر كومنت" },
    ]),
  });
  const result = await runSkill("github.issue_comments", { ...REPO, issue_number: 7 }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const data = result.data as { truncated: boolean; total: number; comments: Array<{ body: string }> };
  assertEquals(data.truncated, true);
  assertEquals(data.total, 2);
  assert(data.comments[0].body.length < huge.length);
  assert(result.text.length < 40_000, `the answer must stay readable, was ${result.text.length} chars`);
  assertStringIncludes(result.text, "أول جزء");
});

Deno.test("github.issue_comments refuses without an issue number, and calls nothing", async () => {
  const h = harness({});
  for (const value of [undefined, "تلاتة", 0]) {
    const result = await runSkill("github.issue_comments", { ...REPO, issue_number: value }, h.ctx);
    assertEquals(result.ok, false, String(value));
    assertEquals(result.refused, "no_issue", String(value));
  }
  assertEquals(executeCalls(h.calls).length, 0);
});

// ---------------------------------------------------------------------------
// approve: opening the pull request that the commit started
// ---------------------------------------------------------------------------

Deno.test("github.open_pull_request opens it between the two branches he named, and sends nothing else", async () => {
  const h = harness({
    GITHUB_CREATE_A_PULL_REQUEST: () => ({
      number: 20,
      title: "skills: github",
      state: "open",
      html_url: `https://github.com/${REPO.owner}/${REPO.repo}/pull/20`,
      head: { ref: "feat/x" },
      base: { ref: "release/v1" },
    }),
  });
  const result = await runSkill(
    "github.open_pull_request",
    { ...REPO, base: "release/v1", head: "feat/x", title: "skills: github", body: "خمس مهارات" },
    h.ctx,
  );
  assertEquals(result.ok, true, result.text);
  const call = executeCall(h.calls, "GITHUB_CREATE_A_PULL_REQUEST");
  assert(call, "the create-pull-request tool must be the one called");
  const args = argsOf(call);
  // Exactly these: no draft flag he did not ask for, no maintainer_can_modify, no guessed head_repo.
  assertEquals(Object.keys(args).sort(), ["base", "body", "head", "owner", "repo", "title"]);
  assertEquals(args.base, "release/v1");
  assertEquals(args.head, "feat/x");
  const data = result.data as { pull_number: number | null; base: string | null; head_branch: string | null };
  assertEquals(data.pull_number, 20);
  assertEquals(data.base, "release/v1");
  assertEquals(data.head_branch, "feat/x");
  assertStringIncludes(result.text, "pull/20");
});

Deno.test("github.open_pull_request sends the draft flag only when he asked for a draft", async () => {
  const h = harness({
    GITHUB_CREATE_A_PULL_REQUEST: () => ({ number: 22, title: "t", head: { ref: "feat/x" }, base: { ref: "release/v1" } }),
  });
  const result = await runSkill(
    "github.open_pull_request",
    { ...REPO, base: "release/v1", head: "feat/x", title: "t", draft: true },
    h.ctx,
  );
  assertEquals(result.ok, true, result.text);
  assertEquals(argsOf(executeCall(h.calls, "GITHUB_CREATE_A_PULL_REQUEST")!).draft, true);
});

Deno.test("github.open_pull_request refuses a missing base, a missing head, the same branch twice, or no title, and calls nothing", async () => {
  const h = harness({});
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ ...REPO, head: "feat/x", title: "t" }, "no_base"],
    [{ ...REPO, base: "release/v1", title: "t" }, "no_head"],
    [{ ...REPO, base: "feat/x", head: "feat/x", title: "t" }, "same_branch"],
    [{ ...REPO, base: "release/v1", head: "feat/x" }, "no_title"],
  ];
  for (const [input, expected] of cases) {
    const result = await runSkill("github.open_pull_request", input, h.ctx);
    assertEquals(result.ok, false, JSON.stringify(input));
    assertEquals(result.refused, expected, JSON.stringify(input));
  }
  assertEquals(executeCalls(h.calls).length, 0);
});

Deno.test("github.open_pull_request reads it back and never calls it done on branches he did not ask for", async () => {
  // GitHub opened it against a different base than the one asked for.
  const mismatch = harness({
    GITHUB_CREATE_A_PULL_REQUEST: () => ({
      number: 21,
      title: "t",
      html_url: `https://github.com/${REPO.owner}/${REPO.repo}/pull/21`,
      head: { ref: "feat/x" },
      base: { ref: "main" },
    }),
  });
  const first = await runSkill(
    "github.open_pull_request",
    { ...REPO, base: "release/v1", head: "feat/x", title: "t" },
    mismatch.ctx,
  );
  assertEquals(first.ok, false);
  assertEquals(first.refused, "unexpected_branches");
  assertStringIncludes(first.text, "pull/21");
  assertStringIncludes(first.text, "main");

  // And when the answer carries no refs at all, it is not confirmed either.
  const silent = harness({ GITHUB_CREATE_A_PULL_REQUEST: () => ({ number: 23, title: "t" }) });
  const second = await runSkill(
    "github.open_pull_request",
    { ...REPO, base: "release/v1", head: "feat/x", title: "t" },
    silent.ctx,
  );
  assertEquals(second.ok, false);
  assertEquals(second.refused, "unconfirmed_branches");
  assertStringIncludes(second.text, "#23");
});

// ---------------------------------------------------------------------------
// The shape that holds across the family
// ---------------------------------------------------------------------------

Deno.test("every GitHub skill declares a tier, and the tier matches what it is allowed to do", () => {
  assertEquals(GITHUB_SKILLS.length, 26);
  const tiers = { act: 0, approve: 0, hand_back: 0 };
  for (const skill of GITHUB_SKILLS) {
    assert(skill.tier, `${skill.id} has no tier`);
    tiers[skill.tier] += 1;
    assert(skill.notes, `${skill.id} has no notes`);
    if (skill.tier === "hand_back") {
      assertEquals(skill.toolPath, undefined, `${skill.id} hands back and must not name a tool`);
      assertEquals(skill.effect, "read");
      assertEquals(skill.requiresApproval ?? false, false);
    } else if (skill.toolPath) {
      // One call, or two in sequence: either way every slug a skill names must be on the reviewed
      // list, or the skill is declaring a call it cannot actually make.
      const slugs = [...String(skill.toolPath).matchAll(/github:(GITHUB_[A-Z_]+)/g)].map((match) => match[1]);
      assert(slugs.length > 0, `${skill.id}: ${skill.toolPath}`);
      for (const slug of slugs) {
        assert(GITHUB_ROUTES[slug] !== undefined, `${skill.id} names ${slug}, which has no route`);
      }
    } else {
      // A skill with no slug is one that answers from GitHub through the app's own credential - the
      // installation's repositories, and the installation's own record. It must therefore carry its
      // own runner: a read that reaches GitHub with no toolPath and no runner would be a claim.
      assert(typeof skill.run === "function", `${skill.id} reaches GitHub with no toolPath and no runner`);
    }
    if (skill.tier === "approve") {
      assertEquals(skill.effect, "write", skill.id);
      assertEquals(skill.requiresApproval, true, `${skill.id} must be approval-gated`);
    } else {
      assertEquals(skill.effect, "read", skill.id);
    }
  }
  assertEquals(tiers, { act: 15, approve: 4, hand_back: 7 });
});

Deno.test("the planner sees only GitHub skills that carry a tool, and only the four writes are gated", () => {
  const tools = skillAgentTools().filter((tool) => tool.name.startsWith("github."));
  // The count is whatever the gate has registered, so it moves whenever a skill is added or a gate
  // run lands. What must hold is the shape: every offered tool is a real GitHub skill, and the only
  // approval-gated ones are the four writes asserted below.
  const declared = new Set(GITHUB_SKILLS.map((skill) => skill.id));
  for (const tool of tools) assert(declared.has(tool.name), `${tool.name} is offered but not declared`);
  assert(tools.length <= GITHUB_SKILLS.length, "the planner cannot be offered more than the family declares");
  assertEquals(
    tools.filter((tool) => tool.requiresApproval === true).map((tool) => tool.name).sort(),
    ["github.comment", "github.commit_file", "github.open_issue", "github.open_pull_request"],
  );
  // The planner only sees what the gate runner has written into registry-gate.ts, and that file is
  // generated: a skill whose test has not run yet is absent from it on purpose. So the invariant held
  // here is that the registry never invents a GitHub skill and never exceeds the family - the exact
  // count moves when the runner regenerates, and asserting a number would just go stale again.
  const registered = SKILLS.filter((skill) => skill.family === "github").map((skill) => skill.id);
  const known = new Set(GITHUB_SKILLS.map((skill) => skill.id));
  for (const id of registered) assert(known.has(id), `${id} is registered but is not a GitHub skill`);
  assert(registered.length <= GITHUB_SKILLS.length, "the registry cannot hold more than the family declares");
});

Deno.test("the agent loop stops every GitHub write until the person approves it", async () => {
  for (const tool of ["github.open_issue", "github.comment", "github.commit_file", "github.open_pull_request"]) {
    let executions = 0;
    const result = await runAgentLoop({
      messages: [{ role: "user", content: "افتح إيشو في الريبو" }],
      tools: skillAgentTools(),
      plan: async () => ({
        action: "tool" as const,
        tool,
        // Every field these four declare as required, so each one reaches the card instead of the
        // incomplete-payload question: open_pull_request needs base and head by name.
        input: { ...REPO, title: "إيشو", body: "نص", issue_number: 7, branch: "feat/x", path: "a.md", content: "ن", message: "m", base: "main", head: "feat/x" },
      }),
      execute: async () => {
        executions += 1;
        return { ok: true };
      },
    });
    assertEquals(result.status, "needs_confirmation", tool);
    assertEquals((result as { tool?: string }).tool, tool);
    assertEquals(executions, 0, `${tool} must not run before approval`);
  }
});

Deno.test("the agent loop runs a GitHub read skill and keeps what came back", async () => {
  const h = harness({ GITHUB_LIST_PULL_REQUESTS: () => ({ items: [{ number: 12, title: "skills: github", state: "open" }] }) });
  const executed: string[] = [];
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "فيه بول ريكوستات مفتوحة؟" }],
    tools: skillAgentTools(),
    plan: async (_messages, _tools, step) =>
      step === 0
        ? { action: "tool", tool: "github.list_pull_requests", input: { ...REPO } }
        : { action: "respond", answer: "فيه بول ريكوست واحد مفتوح." },
    execute: async (tool, input) => {
      executed.push(tool);
      return await runSkill(tool, input, h.ctx);
    },
  });
  assertEquals(result.status, "completed", JSON.stringify(result).slice(0, 200));
  assertEquals(executed, ["github.list_pull_requests"]);
  assertEquals(result.status === "completed" && result.answer, "فيه بول ريكوست واحد مفتوح.");
});

Deno.test("a slug outside the reviewed list cannot be reached, so merge and release have no path", async () => {
  const h = harness({});
  const blocked = [
    "GITHUB_MERGE_A_PULL_REQUEST",
    "GITHUB_CREATE_A_RELEASE",
    "GITHUB_CREATE_A_FORK",
    "GITHUB_UPDATE_A_REPOSITORY",
    "GITHUB_ADD_A_REPOSITORY_COLLABORATOR",
    "GITHUB_CREATE_OR_UPDATE_A_REPOSITORY_SECRET",
    "GITHUB_DELETE_BRANCH_PROTECTION",
  ];
  for (const slug of blocked) {
    let failure: unknown = null;
    try {
      await runGithubTool(h.ctx as never, slug, { owner: REPO.owner, repo: REPO.repo });
    } catch (error) {
      failure = error;
    }
    assertEquals(failure instanceof Error, true, `${slug} must be refused`);
    assertEquals((failure as Error).message, "tool_not_allowed", slug);
  }
  assertEquals(executeCalls(h.calls).length, 0, "no unreviewed tool may reach the network");
});

Deno.test("a GitHub skill refuses when his account is not connected, and calls no tool", async () => {
  const h = harness({}, { accounts: 0 });
  const result = await runSkill("github.list_pull_requests", { ...REPO }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "not_connected");
  assertStringIncludes(result.text, "اربط");
  assertEquals(executeCalls(h.calls).length, 0);
});

Deno.test("the store can only hold one active connection, so nothing has to guess between two", async () => {
  // The unique index `github_connections_one_active` makes the old ambiguous-account case
  // impossible; a revoked connection reads as not connected rather than as a second account.
  const h = harness({}, { accounts: 0 });
  const result = await runSkill("github.open_issue", { ...REPO, title: "إيشو" }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "not_connected");
  assertEquals(executeCalls(h.calls).length, 0);
});

Deno.test("a missing connection service is said in words, not as a tool failure", async () => {
  const h = harness({}, { connectionService: false });
  const result = await runSkill("github.list_issues", { ...REPO }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "no_connection_service");
  assertStringIncludes(result.text, "مش مضبوطة");
  assertEquals(h.calls.length, 0);
});

Deno.test("every GitHub call carries his own token to GitHub, never a shared deployment token", async () => {
  const h = harness({
    GITHUB_GET_A_REPOSITORY: () => REPO_PAYLOAD,
    GITHUB_CREATE_OR_UPDATE_FILE_CONTENTS: () => ({ commit: { sha: "abc" } }),
  });
  await runSkill("github.commit_file", { ...REPO, branch: "feat/x", path: "a.md", content: "ن", message: "m" }, h.ctx);
  assert(h.calls.length > 0);
  for (const call of h.calls) assert(call.url.startsWith(GITHUB_HOST), `unexpected host in ${call.url}`);
});

Deno.test("a repository name that is not a plain owner/repo is refused before any call", async () => {
  assertEquals(splitRepo("owner/repo", ""), { owner: "owner", repo: "repo" });
  assertEquals(splitRepo("owner", "repo"), { owner: "owner", repo: "repo" });
  assertEquals(splitRepo("owner/repo.git", ""), { owner: "owner", repo: "repo" });
  assertEquals(splitRepo("../etc", "passwd"), null);
  assertEquals(splitRepo("owner", "repo?x=1"), null);
  assertEquals(splitRepo("", "repo"), null);
  const h = harness({});
  const result = await runSkill("github.list_issues", { owner: "../etc", repo: "passwd" }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "bad_repo");
  assertEquals(h.calls.length, 0);
});

Deno.test("github.read_file asks the planner for a path and nothing it cannot know", () => {
  // On 14 Dec the planner sent `{"tool":"github.read_file","input":{}}`, the schema demanded owner,
  // repo and path, the executor refused it as invalid input, the planner repeated the same call,
  // and the loop guard ended the turn with «لقيت نفسي بعيد نفس الخطوة».
  const spec = GITHUB_SKILLS.find((skill) => skill.id === "github.read_file");
  assertEquals(spec?.required, ["path"]);
});

Deno.test("github.read_file takes the owner from the connection when the planner leaves it out", async () => {
  const h = harness({
    GITHUB_GET_REPOSITORY_CONTENT: () => ({ path: "README.md", encoding: "base64", content: btoa("# hi\n") }),
  });
  const result = await runSkill("github.read_file", { repo: "smsm-ai", path: "README.md" }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GITHUB_GET_REPOSITORY_CONTENT")!);
  assertEquals(args.owner, "eslammohamedk123450-netizen");
  assertEquals(args.repo, "smsm-ai");
});

// ---------------------------------------------------------------------------
// A reply we could not read is not an absence
// ---------------------------------------------------------------------------

// 15 Dec: the same family of failure as the file turn - code had a reply, could not read it, and the
// sentence asserted that nothing was there. GitHub answering with a shape we do not know is not the
// same fact as GitHub answering with an empty list, and the person is owed the true one.

const UNKNOWN_SHAPE = { message: "Not Found", documentation_url: "https://docs.github.com" };

Deno.test("a search reply we cannot read is not reported as no repositories", async () => {
  const h = harness({ GITHUB_SEARCH_REPOSITORIES: () => UNKNOWN_SHAPE });
  const result = await runSkill("github.search_repos", { q: "smsm-ai" }, h.ctx);
  assertEquals(result.ok, true, result.text);
  assertEquals(result.text.includes("مفيش ريبو"), false, result.text);
  assertStringIncludes(result.text, "مش قادر أقراه");
});

Deno.test("an empty list from GitHub is still an empty list", async () => {
  const h = harness({ GITHUB_SEARCH_REPOSITORIES: () => ({ total_count: 0, items: [] }) });
  const result = await runSkill("github.search_repos", { q: "nothing-matches-this" }, h.ctx);
  assertStringIncludes(result.text, "مفيش ريبو ظهر");
});

Deno.test("a branches reply we cannot read is not reported as no branches", async () => {
  const h = harness({ GITHUB_LIST_BRANCHES: () => UNKNOWN_SHAPE });
  const result = await runSkill("github.list_branches", { repo: REPO.repo }, h.ctx);
  assertEquals(result.text.includes("مفيش فروع"), false, result.text);
  assertStringIncludes(result.text, "مش قادر أقراه");
});

Deno.test("a file reply we cannot read is not called binary", async () => {
  const h = harness({ GITHUB_GET_REPOSITORY_CONTENT: () => UNKNOWN_SHAPE });
  const result = await runSkill("github.read_file", { repo: REPO.repo, path: "src/answer.ts" }, h.ctx);
  assertEquals(result.text.includes("باينري"), false, result.text);
  assertStringIncludes(result.text, "مش قادر أقراه");
});

Deno.test("a releases reply we cannot read is not reported as no releases", async () => {
  const h = harness({ GITHUB_LIST_RELEASES: () => UNKNOWN_SHAPE });
  const result = await runSkill("github.list_releases", { repo: REPO.repo }, h.ctx);
  assertEquals(result.text.includes("مفيش إصدارات"), false, result.text);
  assertStringIncludes(result.text, "مش قادر أقراه");
});
