// The connection probe: one call per toolkit, and every way it can fail ends as a state the screen
// can print, never as a thrown request or an invented connection.
//
// The Composio stub is the one the calendar and Drive tests already use, so what this file fakes is
// exactly what the skills see at runtime. GitHub is ours now: it is answered by our own connection
// store, so the stub here also answers `suly_github_connection_status`.
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { harness, QA_UID } from "../ai-router/skills/families/composio_harness.ts";
import { probeConnections, type RpcClient } from "./connections.ts";
import { requiredConnectionToolkits } from "./catalog.ts";

const TOOLKITS = ["github", "googlecalendar", "googledrive"];

function accountCalls(calls: Array<{ url: string }>): string[] {
  return calls
    .filter((call) => call.url.includes("/v3.1/connected_accounts"))
    .map((call) => new URL(call.url).searchParams.get("toolkit_slugs") ?? "");
}

/** A connection service that answers for our own GitHub store as well as for Composio. */
function service(composioKey: string | null, githubConnected: boolean | "error" = false): RpcClient {
  return {
    rpc: async (name: string) => {
      if (name === "suly_service_get_composio_api_key") {
        return composioKey === null
          ? { data: null, error: { message: "missing" } }
          : { data: composioKey, error: null };
      }
      if (name === "suly_github_connection_status") {
        if (githubConnected === "error") return { data: null, error: { message: "boom" } };
        return { data: githubConnected ? [{ connected: true, login: "octo", installation_id: "1", connected_at: null }] : [], error: null };
      }
      return { data: null, error: { message: "unknown" } };
    },
  };
}

Deno.test("the probe asks each toolkit's own owner once, never once per skill", async () => {
  const h = harness({}, { accounts: 1 });
  const states = await probeConnections(service("qa-composio-key", true), QA_UID, TOOLKITS);
  assertEquals(states, { github: "connected", googlecalendar: "connected", googledrive: "connected" });
  const asked = accountCalls(h.calls).sort();
  // GitHub is asked of our own store, so it never appears in a Composio call.
  assertEquals(asked, ["googlecalendar", "googledrive"]);
});

Deno.test("GitHub is read from our own connection store, and its answer is believed", async () => {
  const h = harness({}, { accounts: 1 });
  assertEquals(await probeConnections(service("qa-composio-key", true), QA_UID, ["github"]), { github: "connected" });
  assertEquals(await probeConnections(service("qa-composio-key", false), QA_UID, ["github"]), { github: "none" });
  assertEquals(await probeConnections(service("qa-composio-key", "error"), QA_UID, ["github"]), { github: "unknown" });
  assertEquals(accountCalls(h.calls), [], "GitHub must not be asked of Composio at all");
});

Deno.test("an account that is not connected comes back as none", async () => {
  harness({}, { accounts: 0 });
  const states = await probeConnections(service("qa-composio-key", false), QA_UID, TOOLKITS);
  assertEquals(states, { github: "none", googlecalendar: "none", googledrive: "none" });
});

Deno.test("a failing Composio call is reported as unknown, not as a missing account", async () => {
  harness({}, { accounts: 1 });
  const original = globalThis.fetch;
  (globalThis as unknown as { fetch: typeof fetch }).fetch = (async () =>
    new Response("upstream down", { status: 503 })) as unknown as typeof fetch;
  try {
    const states = await probeConnections(service("qa-composio-key", "error"), QA_UID, TOOLKITS);
    assertEquals(states, { github: "unknown", googlecalendar: "unknown", googledrive: "unknown" });
  } finally {
    (globalThis as unknown as { fetch: typeof fetch }).fetch = original;
  }
});

Deno.test("without the Composio key the Google rows are unclaimed, and GitHub is still answered", async () => {
  // GitHub is our own app, so its row must not depend on a key that belongs to the vendor: if it
  // did, retiring the vendor for GitHub would turn his connected app into "could not check" the
  // moment that key went away.
  harness({}, { accounts: 1 });
  const states = await probeConnections(service(null, true), QA_UID, TOOLKITS);
  assertEquals(states, { github: "connected" });
});

Deno.test("without a signed-in caller nothing is claimed either way", async () => {
  harness({}, { accounts: 1 });
  assertEquals(await probeConnections(service("qa-composio-key", true), null, TOOLKITS), {});
  assertEquals(await probeConnections(null, QA_UID, TOOLKITS), {});
});

Deno.test("the toolkits the catalog asks about come from the registry, and exclude ones it never checks", () => {
  // The Gmail rows now carry a connected-account need and consult it, so gmail belongs in the probe:
  // without it every Gmail row would be offered as available with no mailbox linked.
  // Supabase joined them: it is connected with our own OAuth app, and its rows must turn on only
  // when that grant exists, so it is probed like the others (against our store, not the vendor).
  assertEquals(requiredConnectionToolkits(), ["github", "gmail", "googlecalendar", "googledrive", "supabase"]);
});

Deno.test("GitHub is answered even when the vendor key is missing entirely", async () => {
  // GitHub does not depend on the vendor's key: if it did, retiring the vendor for GitHub would
  // turn his connected app into "could not check" the moment that key went away.
  harness({}, { accounts: 1 });
  assertEquals(await probeConnections(service(null, true), QA_UID, ["github"]), { github: "connected" });
  assertEquals(await probeConnections(service(null, false), QA_UID, ["github"]), { github: "none" });
});

Deno.test("GitHub is answered even when the vendor key is missing entirely", async () => {
  // GitHub does not depend on the vendor's key: if it did, retiring the vendor for GitHub would
  // turn his connected app into "could not check" the moment that key went away.
  harness({}, { accounts: 1 });
  assertEquals(await probeConnections(service(null, true), QA_UID, ["github"]), { github: "connected" });
  assertEquals(await probeConnections(service(null, false), QA_UID, ["github"]), { github: "none" });
});
