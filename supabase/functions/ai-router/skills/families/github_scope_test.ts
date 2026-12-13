// «إيه اللي عندك صلاحية عليه» answered from GitHub, with the installation's own token.
//
// The point of these tests: the answer is the installation's real reach, the credential used for the
// repository list is the installation token (never the person's wider user token), and an empty list
// is reported as "installed, nothing ticked" rather than as a broken connection.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { GITHUB_SKILLS } from "./github.ts";
import type { SkillSpec } from "../types.ts";
import { accessLevel } from "../lib/github_scope.ts";

const UID = "d3bf43e3-2032-4b96-90cf-e5328dff58e7";
const USER_TOKEN = "ghu_user_token_value";
const INSTALLATION_TOKEN = "ghs_installation_token_value";

/** A throwaway RSA key so the app JWT can really be signed, as GitHub requires. */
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

type Call = { url: string; method: string; auth: string };

function context(options: {
  connected?: boolean;
  installationId?: string | null;
  repositories?: Array<Record<string, unknown>>;
  selection?: string;
  tokenStatus?: number;
  listStatus?: number;
  privateKey?: string;
}) {
  const calls: Call[] = [];
  const repositories = options.repositories ?? [];
  const httpFetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ url, method: String(init.method ?? "GET").toUpperCase(), auth: headers.authorization ?? "" });
    if (url.includes("/access_tokens")) {
      const status = options.tokenStatus ?? 201;
      return new Response(JSON.stringify(status < 300 ? { token: INSTALLATION_TOKEN, expires_at: "2026-12-14T02:00:00Z" } : { message: "Bad credentials" }), {
        status,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.includes("/installation/repositories")) {
      const status = options.listStatus ?? 200;
      return new Response(JSON.stringify(status < 300 ? { total_count: repositories.length, repository_selection: options.selection ?? "selected", repositories } : { message: "nope" }), {
        status,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response("{}", { status: 404, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;

  const ctx = {
    userId: UID,
    httpFetch,
    supabase: {
      rpc: (name: string) => {
        if (name === "suly_github_connection_read") {
          return Promise.resolve({
            data: options.connected === false ? [] : [{
              connected: true,
              login: "eslammohamedk123450-netizen",
              access_token: USER_TOKEN,
              installation_id: options.installationId === undefined ? "192443587" : options.installationId,
            }],
            error: null,
          });
        }
        if (name === "suly_github_app_config") {
          return Promise.resolve({
            data: [{
              configured: true,
              app_id: "123456",
              slug: "solina-assistant",
              client_id: "Iv1.test",
              client_secret: "secret",
              private_key: options.privateKey ?? "",
              webhook_secret: null,
            }],
            error: null,
          });
        }
        return Promise.resolve({ data: null, error: { message: "unknown" } });
      },
    },
  };
  return { ctx, calls };
}

// Type-only change from the deploy lane: SkillSpec.run is optional, so every call below was a
// type-check error (TS2532/TS2722) and the registry gate refused every skill as infra_failed. The
// helper now hands back an entry whose run is known to exist. No assertion in this file changed.
function skill(): SkillSpec & { run: NonNullable<SkillSpec["run"]> } {
  const found = GITHUB_SKILLS.find((entry) => entry.id === "github.connection_scope");
  if (!found || !found.run) throw new Error("github.connection_scope is missing");
  return { ...found, run: found.run };
}

Deno.test("github.connection_scope: the answer names the one repository the app was given, from GitHub", async () => {
  const key = await testPrivateKeyPem();
  const { ctx, calls } = context({
    privateKey: key,
    selection: "selected",
    repositories: [{
      full_name: "eslammohamedk123450-netizen/smsm-ai",
      private: true,
      permissions: { admin: false, maintain: false, push: true, triage: false, pull: true },
    }],
  });
  const result = await skill().run({}, ctx as never);
  assertEquals(result.ok, true);
  assert(result.text.includes("ريبو واحد"), result.text);
  assert(result.text.includes("eslammohamedk123450-netizen/smsm-ai"), result.text);
  assert(result.text.includes("خاص"), "the visibility is part of the answer");
  assert(result.text.includes("كتابة"), "the access level is part of the answer");

  // Two calls, in order: mint the installation token with the app JWT, then read the repositories
  // with that token. The person's own token never appears in either.
  assertEquals(calls.length, 2);
  assertEquals(calls[0].url.endsWith("/app/installations/192443587/access_tokens"), true);
  assertEquals(calls[0].auth.startsWith("Bearer ey"), true, "the first call is signed with the app JWT");
  assertEquals(calls[1].url.includes("/installation/repositories"), true);
  assertEquals(calls[1].auth, `Bearer ${INSTALLATION_TOKEN}`);
  assert(!calls.some((call) => call.auth.includes(USER_TOKEN)), "the user token must never be used for the scope answer");
});

Deno.test("github.connection_scope: an app installed with no repository ticked says so, and is not called broken", async () => {
  const key = await testPrivateKeyPem();
  const { ctx } = context({ privateKey: key, repositories: [], selection: "selected" });
  const result = await skill().run({}, ctx as never);
  assertEquals(result.ok, true, "an empty scope is an answer, not a failure");
  assert(result.text.includes("مفيش ولا ريبو مختار"), result.text);
  assert(result.text.includes("مش عطل"), result.text);
  assert(!result.text.includes("مش مربوط"), "an empty list must not read as a missing connection");
});

Deno.test("github.connection_scope: several repositories are listed one per line", async () => {
  const key = await testPrivateKeyPem();
  const { ctx } = context({
    privateKey: key,
    selection: "all",
    repositories: [
      { full_name: "o/one", private: false, permissions: { admin: true } },
      { full_name: "o/two", private: true, permissions: { pull: true } },
    ],
  });
  const result = await skill().run({}, ctx as never);
  assertEquals(result.ok, true);
  assert(result.text.includes("2 ريبو"), result.text);
  assert(result.text.includes("- o/one (عام) — إدارة كاملة"), result.text);
  assert(result.text.includes("- o/two (خاص) — قراءة"), result.text);
});

Deno.test("github.connection_scope: no connection, no installation, and a refused token are three different sentences", async () => {
  const key = await testPrivateKeyPem();
  const disconnected = await skill().run({}, context({ connected: false, privateKey: key }).ctx as never);
  assertEquals(disconnected.refused, "not_connected");

  const noInstall = await skill().run({}, context({ installationId: null, privateKey: key }).ctx as never);
  assertEquals(noInstall.refused, "no_installation");

  const refused = await skill().run({}, context({ privateKey: key, tokenStatus: 401 }).ctx as never);
  assertEquals(refused.ok, false);
  assertEquals(refused.refused, "request_failed");
});

Deno.test("access levels read the strongest permission first", () => {
  assertEquals(accessLevel({ admin: true, maintain: true, push: true, triage: true, pull: true }), "إدارة كاملة");
  assertEquals(accessLevel({ admin: false, maintain: false, push: true, triage: true, pull: true }), "كتابة");
  assertEquals(accessLevel({ admin: false, maintain: false, push: false, triage: false, pull: true }), "قراءة");
  assertEquals(accessLevel({ admin: false, maintain: false, push: false, triage: false, pull: false }), "مفيش صلاحية");
});
