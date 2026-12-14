// One source of truth for "do I have access".
//
// He was told «عندي صلاحية على مستودع سولي بلس» from a search result and then «معاكش صلاحية للقراءة»
// from a failed read. Both were true to their source and together they read as a changing story.
// These tests hold the rule: a search result never establishes access, and a failed read is explained
// from the installation's own repository list rather than inferred from the error.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { GITHUB_SKILLS } from "./github.ts";
import { claimsUntestedPermission } from "../../../_shared/github_access_answer.ts";

const UID = "d3bf43e3-2032-4b96-90cf-e5328dff58e7";
const INSTALLATION_TOKEN = "ghs_installation_token";
const COVERED = "eslammohamedk123450-netizen/suly-plus";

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
    if (url.includes("/contents/")) return json({ message: "Resource not accessible by integration" }, options.contentsStatus ?? 403);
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
  return found;
}

Deno.test("github.read_file: a repo outside the installation says so, and names what is covered", async () => {
  const key = await testPrivateKeyPem();
  const h = context({
    privateKey: key,
    repositories: [{ full_name: COVERED, private: true, permissions: { push: true, pull: true } }],
  });
  try {
    const result = await skill("github.read_file").run(
      { owner: "eslammohamedk123450-netizen", repo: "smsm-ai", path: "README.md" },
      h.ctx as never,
    );
    assertEquals(result.ok, false);
    assertEquals(result.refused, "repo_not_in_installation");
    // Substance, not the sentence: the refusal says it is not covered, names the repo that is, and
    // does not turn "not installed" into a permission the read never tested. The shared module owns
    // the wording, so asserting its exact phrase here would fail the next time it is reworded.
    assert(result.text.includes(COVERED), `the sentence must name what is covered: ${result.text}`);
    assert(!result.text.includes("صلاحية للقراءة"), "not being installed is not a missing read permission");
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
    // a refusal. What it may not do is turn a permission field into a level the read never tested.
    assert(!claimsUntestedPermission(result.text, true), `a real attempt may claim: ${result.text}`);
    assert(result.text.includes("suly-plus"), `the sentence names the repository: ${result.text}`);
    assert(!result.text.includes("من غير صلاحية قراءة المحتوى"), `no level is invented from a field: ${result.text}`);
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
      { full_name: "eslammohamedk123450-netizen/smsm-ai", private: true, html_url: "https://github.com/y", description: null },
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
