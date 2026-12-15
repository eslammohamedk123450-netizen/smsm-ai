// The route table is the allowlist, so it is tested like one.
//
// Every reviewed action must produce exactly one request, every request must carry the values the
// skill meant, and the token must travel in a header rather than in a URL. An action with no route
// must produce nothing at all.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { GITHUB_ROUTES, githubRequestFor, runGithubRest, slugForCall } from "./github_rest.ts";

const REPO = { owner: "eslammohamedk123450-netizen", repo: "smsm-ai" };
const TOKEN = "gho_test-token-value";

type Call = { url: string; method: string; headers: Record<string, string>; body: string | null };

function stubFetch(): Call[] {
  const calls: Call[] = [];
  (globalThis as unknown as { fetch: typeof fetch }).fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    calls.push({
      url: String(input),
      method: String(init.method ?? "GET").toUpperCase(),
      headers: (init.headers ?? {}) as Record<string, string>,
      body: typeof init.body === "string" ? init.body : null,
    });
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return calls;
}

Deno.test("every reviewed action has a route, and the table is the whole allowlist", () => {
  const reviewed = [
    "GITHUB_SEARCH_REPOSITORIES",
    "GITHUB_SEARCH_CODE",
    "GITHUB_GET_THE_AUTHENTICATED_USER",
    "GITHUB_GET_A_REPOSITORY",
    "GITHUB_GET_REPOSITORY_CONTENT",
    "GITHUB_LIST_BRANCHES",
    "GITHUB_LIST_COMMITS",
    "GITHUB_LIST_RELEASES",
    "GITHUB_LIST_REPOSITORY_ISSUES",
    "GITHUB_GET_AN_ISSUE",
    "GITHUB_LIST_ISSUE_COMMENTS",
    "GITHUB_CREATE_AN_ISSUE",
    "GITHUB_CREATE_AN_ISSUE_COMMENT",
    "GITHUB_LIST_PULL_REQUESTS",
    "GITHUB_GET_A_PULL_REQUEST",
    "GITHUB_CREATE_A_PULL_REQUEST",
    "GITHUB_COMPARE_TWO_COMMITS",
    "GITHUB_CREATE_OR_UPDATE_FILE_CONTENTS",
    "GITHUB_LIST_WORKFLOW_RUNS_FOR_A_REPOSITORY",
  ];
  assertEquals(Object.keys(GITHUB_ROUTES).sort(), [...reviewed].sort());
});

Deno.test("an action that is not reviewed produces no request at all", () => {
  for (const slug of ["GITHUB_MERGE_A_PULL_REQUEST", "GITHUB_DELETE_A_BRANCH", "GMAIL_SEND_MESSAGE", ""]) {
    assertEquals(githubRequestFor(slug, { ...REPO }), null, slug);
  }
});

Deno.test("a repository action needs both halves of the name, encoded so they cannot smuggle a path", () => {
  assertEquals(githubRequestFor("GITHUB_GET_A_REPOSITORY", { owner: "", repo: "r" }), null);
  assertEquals(githubRequestFor("GITHUB_GET_A_REPOSITORY", { owner: "o", repo: "" }), null);
  const request = githubRequestFor("GITHUB_GET_A_REPOSITORY", { owner: "o/../x", repo: "r?y=1" })!;
  assertEquals(request.path, "/repos/o%2F..%2Fx/r%3Fy%3D1");
});

Deno.test("a file path keeps its slashes and encodes each segment", () => {
  const request = githubRequestFor("GITHUB_GET_REPOSITORY_CONTENT", { ...REPO, path: "docs/a b.md" })!;
  assertEquals(request.path, `/repos/${REPO.owner}/${REPO.repo}/contents/docs/a%20b.md`);
  assertEquals(githubRequestFor("GITHUB_GET_REPOSITORY_CONTENT", { ...REPO, path: "/" }), null);
});

Deno.test("an issue or pull action refuses without a number", () => {
  assertEquals(githubRequestFor("GITHUB_GET_AN_ISSUE", { ...REPO }), null);
  assertEquals(githubRequestFor("GITHUB_GET_A_PULL_REQUEST", { ...REPO }), null);
  const issue = githubRequestFor("GITHUB_GET_AN_ISSUE", { ...REPO, issue_number: 7 })!;
  assertEquals(issue.path, `/repos/${REPO.owner}/${REPO.repo}/issues/7`);
  const pull = githubRequestFor("GITHUB_GET_A_PULL_REQUEST", { ...REPO, pull_number: 12 })!;
  assertEquals(pull.path, `/repos/${REPO.owner}/${REPO.repo}/pulls/12`);
});

Deno.test("the filters a skill sends reach the query, and the ones it did not send do not", () => {
  const commits = githubRequestFor("GITHUB_LIST_COMMITS", { ...REPO, per_page: 20, sha: "feat/x", path: "a.md" })!;
  assertEquals(commits.query, { per_page: "20", sha: "feat/x", path: "a.md" });
  const plain = githubRequestFor("GITHUB_LIST_COMMITS", { ...REPO, per_page: 20 })!;
  assertEquals(plain.query, { per_page: "20" });
  const branches = githubRequestFor("GITHUB_LIST_BRANCHES", { ...REPO, per_page: 50, protected: true })!;
  assertEquals(branches.query, { per_page: "50", protected: "true" });
  const notProtected = githubRequestFor("GITHUB_LIST_BRANCHES", { ...REPO, per_page: 50, protected: false })!;
  assertEquals(notProtected.query, { per_page: "50" });
});

Deno.test("a compare puts base...head in one segment, so a branch slash cannot split the path", () => {
  const request = githubRequestFor("GITHUB_COMPARE_TWO_COMMITS", { ...REPO, basehead: "release/v1...feat/x" })!;
  assertEquals(request.path, `/repos/${REPO.owner}/${REPO.repo}/compare/release%2Fv1...feat%2Fx`);
});

Deno.test("a new issue carries a title, and only the parts he gave", () => {
  const request = githubRequestFor("GITHUB_CREATE_AN_ISSUE", { ...REPO, title: "عطل", body: "التفاصيل", labels: ["bug"] })!;
  assertEquals(request.body, { title: "عطل", body: "التفاصيل", labels: ["bug"] });
  const bare = githubRequestFor("GITHUB_CREATE_AN_ISSUE", { ...REPO, title: "عطل" })!;
  assertEquals(bare.body, { title: "عطل" });
});

Deno.test("a pull request sends the draft flag only when he asked for a draft", () => {
  const normal = githubRequestFor("GITHUB_CREATE_A_PULL_REQUEST", { ...REPO, title: "t", head: "feat/x", base: "release/v1" })!;
  assertEquals(normal.body, { title: "t", head: "feat/x", base: "release/v1" });
  const draft = githubRequestFor("GITHUB_CREATE_A_PULL_REQUEST", { ...REPO, title: "t", head: "feat/x", base: "release/v1", draft: true })!;
  assertEquals((draft.body as Record<string, unknown>).draft, true);
});

Deno.test("the file body is base64 of the text, so Arabic content survives the trip", () => {
  const request = githubRequestFor("GITHUB_CREATE_OR_UPDATE_FILE_CONTENTS", {
    ...REPO,
    branch: "feat/x",
    path: "a.md",
    content: "سولينا\n",
    message: "m",
  })!;
  const body = request.body as Record<string, unknown>;
  const decoded = new TextDecoder().decode(Uint8Array.from(atob(String(body.content)), (char) => char.charCodeAt(0)));
  assertEquals(decoded, "سولينا\n");
  assertEquals(body.branch, "feat/x");
  assertEquals(body.message, "m");
});

Deno.test("the token travels in a header, never in the URL, and a refused route never reaches the network", async () => {
  const calls = stubFetch();
  const outcome = await runGithubRest(TOKEN, "GITHUB_GET_A_REPOSITORY", { ...REPO });
  assertEquals(outcome.ok, true);
  assertEquals(calls.length, 1);
  assertEquals(calls[0].url, `https://api.github.com/repos/${REPO.owner}/${REPO.repo}`);
  assert(!calls[0].url.includes(TOKEN), "the token must not appear in a URL");
  assertEquals(calls[0].headers.authorization, `Bearer ${TOKEN}`);

  const before = calls.length;
  const refused = await runGithubRest(TOKEN, "GITHUB_DELETE_A_BRANCH", { ...REPO });
  assertEquals(refused, { ok: false, unavailable: "tool_not_allowed" });
  assertEquals(calls.length, before, "an action with no route must not reach the network");
});

Deno.test("an update to an existing file reads its sha first, so the write replaces instead of failing", async () => {
  const calls: Call[] = [];
  const original = globalThis.fetch;
  (globalThis as unknown as { fetch: typeof fetch }).fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const method = String(init.method ?? "GET").toUpperCase();
    calls.push({
      url: String(input),
      method,
      headers: (init.headers ?? {}) as Record<string, string>,
      body: typeof init.body === "string" ? init.body : null,
    });
    if (method === "GET") {
      return new Response(JSON.stringify({ sha: "blob-sha-1" }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ commit: { sha: "c1" } }), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  try {
    const outcome = await runGithubRest(TOKEN, "GITHUB_CREATE_OR_UPDATE_FILE_CONTENTS", {
      ...REPO,
      branch: "feat/x",
      path: "a.md",
      content: "x",
      message: "m",
    });
    assertEquals(outcome.ok, true);
    assertEquals(calls.map((call) => call.method), ["GET", "PUT"]);
    assertEquals(JSON.parse(String(calls[1].body)).sha, "blob-sha-1");
  } finally {
    (globalThis as unknown as { fetch: typeof fetch }).fetch = original;
  }
});

Deno.test("a GitHub error is a plain failure, not a retry with more access", async () => {
  const original = globalThis.fetch;
  (globalThis as unknown as { fetch: typeof fetch }).fetch = (async () =>
    new Response(JSON.stringify({ message: "Not Found" }), { status: 404 })) as unknown as typeof fetch;
  try {
    const outcome = await runGithubRest(TOKEN, "GITHUB_GET_A_REPOSITORY", { ...REPO });
    assertEquals(outcome, { ok: false, unavailable: "tool_failed" });
  } finally {
    (globalThis as unknown as { fetch: typeof fetch }).fetch = original;
  }
});

Deno.test("a call can be read back to the action that made it", () => {
  assertEquals(slugForCall("GET", `/repos/${REPO.owner}/${REPO.repo}/issues`), "GITHUB_LIST_REPOSITORY_ISSUES");
  assertEquals(slugForCall("POST", `/repos/${REPO.owner}/${REPO.repo}/issues`), "GITHUB_CREATE_AN_ISSUE");
  assertEquals(slugForCall("GET", "/user"), "GITHUB_GET_THE_AUTHENTICATED_USER");
  assertEquals(slugForCall("DELETE", `/repos/${REPO.owner}/${REPO.repo}`), null);
});
