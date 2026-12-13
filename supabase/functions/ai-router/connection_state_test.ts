// Who answers "is this app connected?" — one app, one owner.
//
// GitHub is our own GitHub App: the connection is the installation the person made and the token in
// our vault, so the vendor has nothing to say about it. Asking the vendor anyway reported a
// connected account as missing, and the turn then sent him a connect link for an app he had already
// installed. These tests hold the split: GitHub from our store, Google from the vendor, and a failed
// read on either side leaves that side unknown rather than claiming "not connected".
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { COMPOSIO_KEY, harness, QA_UID } from "./skills/families/composio_harness.ts";
import { readConnectionState } from "./connection_state.ts";

type Rpc = (name: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;

function service(options: { composioKey?: string | null; github?: boolean | "error" } = {}): { rpc: Rpc } {
  const composioKey = options.composioKey === undefined ? COMPOSIO_KEY : options.composioKey;
  const github = options.github ?? false;
  return {
    rpc: (name: string) => {
      if (name === "suly_service_get_composio_api_key") {
        return Promise.resolve(
          composioKey === null ? { data: null, error: { message: "missing" } } : { data: composioKey, error: null },
        );
      }
      if (name === "suly_github_connection_status") {
        if (github === "error") return Promise.resolve({ data: null, error: { message: "boom" } });
        return Promise.resolve({
          data: github ? [{ connected: true, login: "octo", installation_id: "77", connected_at: null }] : [],
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: { message: "unknown" } });
    },
  };
}

Deno.test("GitHub is answered by our own store, and the vendor is never asked about it", async () => {
  const h = harness({}, { accounts: 1 });
  const state = await readConnectionState(service({ github: true }), QA_UID);
  assertEquals(state.github, { connected: true });
  assert("gmail" in state, "the Google toolkits are still read from the vendor");
  const vendorCalls = h.calls.filter((call) => call.url.includes("/v3.1/connected_accounts"));
  assert(vendorCalls.length > 0, "the vendor was not consulted at all");
  for (const call of vendorCalls) {
    const slug = new URL(call.url).searchParams.get("toolkit_slugs") ?? "";
    assertEquals(slug.includes("github"), false, `the vendor was asked about github: ${call.url}`);
  }
});

Deno.test("a connected GitHub app reads as connected even when the vendor says nothing", async () => {
  harness({}, { accounts: 0 });
  const state = await readConnectionState(service({ github: true }), QA_UID);
  assertEquals(state.github, { connected: true }, "our own connection is not the vendor's to deny");
  assertEquals(state.gmail, { connected: false });
});

Deno.test("a failed GitHub read is unknown, never 'not connected'", async () => {
  harness({}, { accounts: 1 });
  const state = await readConnectionState(service({ github: "error" }), QA_UID);
  assert(!("github" in state), "a broken read must leave github absent, so the block says unknown");
  assert("gmail" in state, "one side failing does not take the other side with it");
});

Deno.test("a missing vendor key leaves Google unknown and GitHub still answered", async () => {
  harness({}, { accounts: 1 });
  const state = await readConnectionState(service({ composioKey: null, github: true }), QA_UID);
  assertEquals(state.github, { connected: true }, "GitHub does not depend on the vendor's key");
  assert(!("gmail" in state), "Google is unknown when the vendor cannot be read");
});
