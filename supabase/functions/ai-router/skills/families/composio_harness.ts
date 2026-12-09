// The Composio stub the calendar, Drive and catalog tests share.
//
// The real helpers call `fetch` themselves, so a harness installs its stub as the global fetch for
// the duration of one test: the tool slug, the exact arguments and the connected-account lookup are
// then asserted as they would leave the function, with no network. One definition, so a test that
// checks availability and a test that checks a skill cannot drift apart in what they fake.
import type { SkillContext } from "../types.ts";

export const QA_UID = "d3bf43e3-2032-4b96-90cf-e5328dff58e7";
export const QA_EMAIL = "qa-test@smsm-ai.example";
export const COMPOSIO_KEY = "qa-composio-key";
export const COMPOSIO_HOST = "https://backend.composio.dev/api";

export type Call = { url: string; method: string; body: string | null };

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

export function connectedAccount(slug: string, index: number) {
  return { id: `ca-${slug}-${index}`, toolkit: { slug }, status: "ACTIVE", is_disabled: false };
}

export interface HarnessOptions {
  /** How many active accounts the toolkit has. 0 means the person never connected it. */
  accounts?: number;
  storage?: boolean;
  /** false leaves the skill context without a database handle, as a misconfigured runtime would. */
  connectionService?: boolean;
}

export type Handler = (args: Record<string, unknown>, call: Call) => unknown;

export function harness(handlers: Record<string, Handler>, options: HarnessOptions = {}) {
  const calls: Call[] = [];
  const uploads: Array<{ filename: string; mime: string; bytes: number }> = [];
  const accounts = options.accounts ?? 1;
  const httpFetch = async (input: string | URL | Request, init: RequestInit = {}) => {
    const call: Call = {
      url: String(input),
      method: String(init.method ?? "GET").toUpperCase(),
      body: typeof init.body === "string" ? init.body : null,
    };
    calls.push(call);
    if (call.url.includes("/v3.1/connected_accounts")) {
      const slug = new URL(call.url).searchParams.get("toolkit_slugs") ?? "";
      return json({ items: Array.from({ length: accounts }, (_value, index) => connectedAccount(slug, index)) });
    }
    const match = /\/v3\.1\/tools\/execute\/([A-Z_]+)$/.exec(call.url);
    if (match) {
      const handler = handlers[match[1]];
      const args = call.body ? (JSON.parse(call.body).arguments ?? {}) : {};
      if (!handler) return json({ successful: false, error: `unexpected tool ${match[1]}` });
      return json({ successful: true, data: handler(args, call) });
    }
    return null;
  };
  // The connected-account helpers use the global fetch; this test file is its own process, and
  // each harness replaces the stub before the skill runs.
  (globalThis as unknown as { fetch: typeof fetch }).fetch = httpFetch as unknown as typeof fetch;
  const ctx = {
    supabase: options.connectionService === false
      ? {}
      : { rpc: async (name: string) => (name === "suly_service_get_composio_api_key" ? { data: COMPOSIO_KEY, error: null } : { data: null, error: { message: "unknown" } }) },
    userId: QA_UID,
    httpFetch,
    ...(options.storage === false
      ? {}
      : {
        upload: async ({ bytes, filename, mime }: { bytes: Uint8Array; filename: string; mime: string }) => {
          uploads.push({ filename, mime, bytes: bytes.byteLength });
          return { url: `https://files.example/${encodeURIComponent(filename)}`, path: `skills/${filename}` };
        },
      }),
  } as unknown as SkillContext;
  return { ctx, calls, uploads };
}
