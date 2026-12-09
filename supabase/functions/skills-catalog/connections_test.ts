// The connection probe: one call per toolkit, and every way it can fail ends as a state the screen
// can print, never as a thrown request or an invented connection.
//
// The Composio stub is the one the calendar and Drive tests already use, so what this file fakes is
// exactly what the skills see at runtime.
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

Deno.test("the probe asks about each toolkit once, never once per skill", async () => {
  const h = harness({}, { accounts: 1 });
  const states = await probeConnections(h.ctx.supabase as unknown as RpcClient, QA_UID, TOOLKITS);
  assertEquals(states, { github: "connected", googlecalendar: "connected", googledrive: "connected" });
  const asked = accountCalls(h.calls).sort();
  assertEquals(asked, ["github", "googlecalendar", "googledrive"]);
});

Deno.test("an account that is not connected comes back as none", async () => {
  const h = harness({}, { accounts: 0 });
  const states = await probeConnections(h.ctx.supabase as unknown as RpcClient, QA_UID, TOOLKITS);
  assertEquals(states, { github: "none", googlecalendar: "none", googledrive: "none" });
});

Deno.test("a failing Composio call is reported as unknown, not as a missing account", async () => {
  harness({}, { accounts: 1 });
  const original = globalThis.fetch;
  (globalThis as unknown as { fetch: typeof fetch }).fetch = (async () =>
    new Response("upstream down", { status: 503 })) as unknown as typeof fetch;
  try {
    const states = await probeConnections({ rpc: async () => ({ data: "qa-composio-key", error: null }) }, QA_UID, TOOLKITS);
    assertEquals(states, { github: "unknown", googlecalendar: "unknown", googledrive: "unknown" });
  } finally {
    (globalThis as unknown as { fetch: typeof fetch }).fetch = original;
  }
});

Deno.test("without the Composio key nothing is claimed either way", async () => {
  harness({}, { accounts: 1 });
  const states = await probeConnections({ rpc: async () => ({ data: null, error: { message: "missing" } }) }, QA_UID, TOOLKITS);
  assertEquals(states, {});
});

Deno.test("without a signed-in caller nothing is claimed either way", async () => {
  harness({}, { accounts: 1 });
  assertEquals(await probeConnections({ rpc: async () => ({ data: "qa-composio-key", error: null }) }, null, TOOLKITS), {});
  assertEquals(await probeConnections(null, QA_UID, TOOLKITS), {});
});

Deno.test("the toolkits the catalog asks about come from the registry, and exclude ones it never checks", () => {
  // Gmail is on the list because its rows now carry the mailbox need: they run on the person's own
  // connected account and refuse without one, so the catalog has to ask about gmail too.
  assertEquals(requiredConnectionToolkits(), ["github", "gmail", "googlecalendar", "googledrive"]);
});
