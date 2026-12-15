// One source of truth for "do I have access".
//
// He was told «عندي صلاحية على مستودع سولي بلس» from a search result and then «معاكش صلاحية للقراءة»
// from a failed read. Both were true to their source and together they read as a changing story.
// These tests hold the rule: a search result never establishes access, and a failed read is explained
// from the installation's own repository list rather than inferred from the error.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { GITHUB_SKILLS } from "./github.ts";
import { claimsUntestedPermission, githubAccessAnswer } from "../../../_shared/github_access_answer.ts";

const UID = "d3bf43e3-2032-4b96-90cf-e5328dff58e7";
const INSTALLATION_TOKEN = "ghs_installation_token";
/** The repository his installation actually covers, as it is today. Fixtures follow reality so a
 *  sentence that reaches him cannot name the wrong repository. */
const COVERED = "eslammohamedk123450-netizen/suly-plus";
/** A repository the installation does not cover. Deliberately not one of his: the fixture only needs
 *  a name outside the list, and naming one of his would put a wrong grant in front of him if it ever
 *  reached a sentence. */
const NOT_COVERED = "other-owner/other-repo";

async function testPrivateKeyPem(): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  let binary = "";
  for (const byte of pkcs8) binary += String.fromCharCode(byte);
  const body = btoa(binary).replace(/(.{64})/g, "$1\n");
  return `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----`;
}

type Call = { url: string; method: string };

function context(options: {
  privateKey: string;
  repositories: Array<Record<string, unknown>>;
  searchResults?: Array<Record<string, unknown>>;
  contentsStatus?: number;
}) {
  const calls: Call[] = [];
  const httpFetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const method = String(init.method ?? "GET").toUpperCase();
    calls.push({ url, method });
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.includes("/access_tokens")) return json({ token: INSTALLATION_TOKEN, expires_at: "2026-12-14T03:00:00Z" }, 201);
    if (url.includes("/installation/repositories")) {
      return json({ total_count: options.repositories.length, repository_selection: "selected", repositories: options.repositories });
    }
    if (url.includes("/search/repositories")) return json({ total_count: (options.searchResults ?? []).length, items: options.searchResults ?? [] });
    if (url.includes("/contents/")) {
      const status = options.contentsStatus ?? 403;
      if (status === 200) {
        return json({ name: "README.md", path: "README.md", size: 11, encoding: "base64", content: btoa("# Suly Plus") }, 200);
      }
      return json({ message: "Resource not accessible by integration" }, status);
    }
    return json({ message: "not found" }, 404);
  }) as unknown as typeof fetch;

  const ctx = {
    userId: UID,
    supabase: {
      rpc: (name: string) => {
        if (name === "suly_github_connection_read") {
          return Promise.resolve({
            data: [{ connected: true, login: "eslammohamedk123450-netizen", access_token: "ghu_user", installation_id: "192443587" }],
            error: null,
          });
        }
        if (name === "suly_github_app_config") {
          return Promise.resolve({
            data: [{ configured: true, app_id: "1", slug: "solina-assistant", client_id: "c", client_secret: "s", private_key: options.privateKey, webhook_secret: null }],
            error: null,
          });
        }
        return Promise.resolve({ data: null, error: { message: "unknown" } });
      },
    },
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = httpFetch;
  return { ctx, calls, restore: () => { globalThis.fetch = realFetch; } };
}

function skill(id: string) {
  const found = GITHUB_SKILLS.find((entry) => entry.id === id);
  if (!found) throw new Error(`missing skill ${id}`);
  // A skill without a run body cannot be exercised, and the spec types `run` as optional. Narrowing
  // it here is what keeps `skill(...).run(...)` type-checking instead of aborting the whole runner.
  if (!found.run) throw new Error(`skill ${id} has no run to test`);
  return { ...found, run: found.run };
}

Deno.test("github.read_file: a repo outside the installation says so, and names what is covered", async () => {
  const key = await testPrivateKeyPem();
  const h = context({
    privateKey: key,
    repositories: [{ full_name: COVERED, private: true, permissions: { push: true, pull: true } }],
  });
  try {
    const result = await skill("github.read_file").run(
      { owner: "other-owner", repo: "other-repo", path: "README.md" },
      h.ctx as never,
    );
    assertEquals(result.ok, false);
    assertEquals(result.refused, "repo_not_in_installation");
    // Compared against the module's own sentence rather than a copy of its wording: the shared module
    // is the canonical source, so a copy edit there must not turn this test red.
    assertEquals(result.text, githubAccessAnswer({ kind: "not_in_installation", repository: NOT_COVERED, covered: [COVERED] }));
    assert(result.text.includes(COVERED), `the sentence must name what is covered: ${result.text}`);
    assert(!claimsUntestedPermission(result.text, true), "a repository outside the installation is a real answer, not an untested claim");
  } finally {
    h.restore();
  }
});

Deno.test("github.read_file: a refused read is reported as a refusal, not as a permission level", async () => {
  const key = await testPrivateKeyPem();
  const h = context({
    privateKey: key,
    repositories: [{ full_name: COVERED, private: true, permissions: { push: false, pull: false, triage: true } }],
  });
  try {
    const result = await skill("github.read_file").run(
      { owner: "eslammohamedk123450-netizen", repo: "suly-plus", path: "README.md" },
      h.ctx as never,
    );
    assertEquals(result.ok, false);
    assertEquals(result.refused, "missing_permission");
    // The attempt happened and GitHub refused it, so the sentence may say so - and it must say it as
    // a refusal, with GitHub's own reason, not as a permission level read off a field.
    assert(!claimsUntestedPermission(result.text, true), `a real attempt may claim: ${result.text}`);
    assert(result.text.includes("suly-plus"), `the sentence names the repository: ${result.text}`);
    assert(result.text.startsWith(githubAccessAnswer({ kind: "read_refused", repository: COVERED, reason: "tool_failed" }).slice(0, 20)), `the sentence is the module's refusal: ${result.text}`);
  } finally {
    h.restore();
  }
});

Deno.test("github.search_repos: a search result is marked as covered or not, and never as access on its own", async () => {
  const key = await testPrivateKeyPem();
  const h = context({
    privateKey: key,
    repositories: [{ full_name: COVERED, private: true, permissions: { push: true, pull: true } }],
    searchResults: [
      { full_name: COVERED, private: true, html_url: "https://github.com/x", description: null },
      { full_name: NOT_COVERED, private: true, html_url: "https://github.com/y", description: null },
    ],
  });
  try {
    const result = await skill("github.search_repos").run({ q: "user:eslammohamedk123450-netizen" }, h.ctx as never);
    assertEquals(result.ok, true);
    assert(result.text.includes("عندي وصول"), result.text);
    assert(result.text.includes("مش جوه التثبيت"), result.text);
    assert(result.text.includes("مش دليل"), "the answer must say a search result is not access");
  } finally {
    h.restore();
  }
});


Deno.test("github.read_file: the account comes from the connection, so nobody is asked for it", async () => {
  const key = await testPrivateKeyPem();
  const h = context({
    privateKey: key,
    repositories: [{ full_name: COVERED, private: true, permissions: { push: true, pull: true } }],
    contentsStatus: 200,
  });
  try {
    // No owner in the input: exactly what the turn had when she asked «ما هو حساب GitHub الخاص بك؟».
    const result = await skill("github.read_file").run({ repo: "suly-plus", path: "README.md" }, h.ctx as never);
    assertEquals(result.ok, true, result.text);
    assert(
      h.calls.some((call) => call.url.includes("/repos/eslammohamedk123450-netizen/suly-plus/contents/README.md")),
      `the owner must come from the connected login: ${JSON.stringify(h.calls.map((c) => c.url))}`,
    );
  } finally {
    h.restore();
  }
});

Deno.test("github.read_file: a repository left out resolves to the one repository the installation covers", async () => {
  const key = await testPrivateKeyPem();
  const h = context({
    privateKey: key,
    repositories: [{ full_name: COVERED, private: true, permissions: { push: true, pull: true } }],
    contentsStatus: 200,
  });
  try {
    const result = await skill("github.read_file").run({ path: "README.md" }, h.ctx as never);
    assertEquals(result.ok, true, result.text);
    assert(
      h.calls.some((call) => call.url.includes(`/repos/${COVERED}/contents/README.md`)),
      `the single covered repository is the target: ${JSON.stringify(h.calls.map((c) => c.url))}`,
    );
  } finally {
    h.restore();
  }
});
