// Who answers "is this app connected?" — one app, one owner, and nobody is asked outbound.
//
// GitHub is our own GitHub App: the connection is the installation the person made and the token in
// our vault, so the vendor has nothing to say about it. Asking the vendor anyway reported a
// connected account as missing, and the turn then sent him a connect link for an app he had already
// installed.
//
// Google used to be asked of the vendor on every reply, which is the traffic he noticed on 14 Dec.
// It now comes from our own record: a completed run of one of that toolkit's tools. These tests
// hold three things: the vendor is never called from here at all, a completed read is what makes an
// app connected, and a missing or failed record leaves the app unknown rather than "not connected".
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { harness, QA_UID } from "./skills/families/composio_harness.ts";
import { readConnectionState } from "./connection_state.ts";

type Rpc = (name: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
/** The row shape `recordToolExecution` writes: status, toolkit, tool and reason, all nullable. */
type ToolSummary = { status?: string; toolkit?: string | null; tool?: string | null; reason?: string | null };
type Row = { tool_name?: string; status?: string; completed_at?: string; result_summary?: ToolSummary | null };

type ServiceOptions = {
  github?: boolean | "error";
  /** Rows the tool log answers with. "error" is a store that refused the read. */
  toolRows?: Row[] | "error";
  /** false leaves the client without a table handle, as a misconfigured runtime would. */
  store?: boolean;
};

function service(options: ServiceOptions = {}): { rpc: Rpc; from?: (table: string) => unknown } {
  const github = options.github ?? false;
  const toolRows = options.toolRows ?? [];
  const rpc: Rpc = (name) => {
    // The vendor key is available, so a vendor read is possible and a test that sees one is real.
    if (name === "suly_service_get_composio_api_key") {
      return Promise.resolve({ data: "qa-composio-key", error: null });
    }
    if (name === "suly_github_connection_status") {
      if (github === "error") return Promise.resolve({ data: null, error: { message: "boom" } });
      return Promise.resolve({
        data: github ? [{ connected: true, login: "octo", installation_id: "77", connected_at: null }] : [],
        error: null,
      });
    }
    return Promise.resolve({ data: null, error: { message: "unknown" } });
  };
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    limit: () =>
      Promise.resolve(
        toolRows === "error" ? { data: null, error: { message: "boom" } } : { data: toolRows, error: null },
      ),
  };
  const client: { rpc: Rpc; from?: (table: string) => unknown } = { rpc };
  if (options.store !== false) client.from = () => chain;
  return client;
}

/** Every outbound call the vendor would have seen, by the path that answers "is it connected". */
function vendorStatusCalls(calls: Array<{ url: string }>): string[] {
  return calls.filter((call) => call.url.includes("/v3.1/connected_accounts")).map((call) => call.url);
}

Deno.test("the module cannot reach the vendor at all", async () => {
  // Read by path, not through import.meta.url: the local runner loads modules from a copy, so a
  // URL-relative read would assert on the wrong file and pass without checking anything.
  let source = "";
  for (
    const path of [
      "supabase/functions/ai-router/connection_state.ts",
      "/tmp/fix/supabase/functions/ai-router/connection_state.ts",
    ]
  ) {
    try {
      const text = await Deno.readTextFile(path);
      if (text.includes("readConnectionState")) {
        source = text;
        break;
      }
    } catch {
      // try the next path
    }
  }
  assert(source.length > 0, "could not read connection_state.ts, so this guard would prove nothing");
  for (const forbidden of ["getComposioConnectionStatus", "listComposioAccounts", "readComposioApiKey", "composioRequest", "fetch("]) {
    assertEquals(
      source.includes(forbidden),
      false,
      `connection_state.ts still has a path to the vendor: ${forbidden}`,
    );
  }
});

Deno.test("the row that records a refusal carries the toolkit and the code", async () => {
  // The reader is only as good as the row it reads. A skill refuses with `refused: "not_connected"`
  // and names no toolkit, so the writer has to fill both or the downgrade never happens in
  // production while the reader tests still pass.
  let source = "";
  for (const path of ["supabase/functions/ai-router/index.ts", "/tmp/fix/supabase/functions/ai-router/index.ts"]) {
    try {
      const text = await Deno.readTextFile(path);
      if (text.includes("recordToolExecution")) {
        source = text;
        break;
      }
    } catch {
      // try the next path
    }
  }
  assert(source.length > 0, "could not read index.ts, so this guard would prove nothing");
  assert(source.includes("resultRecord.refused"), "the refusal code the skills emit is dropped");
  assert(source.includes("toolkitForToolName(registered.name)"), "the row does not name the toolkit");
});

Deno.test("a reply asks the vendor nothing at all about connections", async () => {
  const h = harness({}, { accounts: 3 });
  const realFetch = globalThis.fetch;
  let outbound = 0;
  globalThis.fetch = ((...args: Parameters<typeof fetch>) => {
    outbound += 1;
    return realFetch(...args);
  }) as typeof fetch;
  try {
    await readConnectionState(service({ github: true, toolRows: [{ tool_name: "gmail.search" }] }), QA_UID);
  } finally {
    globalThis.fetch = realFetch;
  }
  assertEquals(vendorStatusCalls(h.calls), [], "the connection state was read outbound");
  assertEquals(outbound, 0, "a reply made an outbound call to answer what apps are connected");
});

Deno.test("a completed Gmail read is what says Gmail is connected", async () => {
  harness({}, { accounts: 0 });
  const state = await readConnectionState(
    service({ toolRows: [{ tool_name: "gmail.read_thread" }, { tool_name: "calendar.list_events" }] }),
    QA_UID,
  );
  assertEquals(state.gmail, { connected: true });
  assertEquals(state.googlecalendar, { connected: true });
  assert(!("googledrive" in state), "an app with no completed read is unknown, not guessed either way");
});

Deno.test("a read that ran through the connector counts, because that is how his mail is read", async () => {
  harness({}, { accounts: 0 });
  const state = await readConnectionState(
    service({
      toolRows: [
        { tool_name: "connected_app.read", result_summary: { toolkit: "gmail" } },
        { tool_name: "connected_app.read", result_summary: { toolkit: "googledrive" } },
        { tool_name: "web.search", result_summary: { toolkit: null } },
      ],
    }),
    QA_UID,
  );
  assertEquals(state.gmail, { connected: true });
  assertEquals(state.googledrive, { connected: true });
  assert(!("googlecalendar" in state), "a connector row names one toolkit, not the family");
});

Deno.test("a completed row does not outlive the refusal that came after it", async () => {
  harness({}, { accounts: 1 });
  // Newest first, as the store returns them: he read mail on the 15th, and a read he asked for on
  // the 17th came back not_connected. Saying "connected" from the older row is the stale claim.
  const state = await readConnectionState(
    service({
      toolRows: [
        { tool_name: "gmail.search", completed_at: "2026-12-17T09:00:00Z", result_summary: { reason: "not_connected" } },
        { tool_name: "gmail.search", completed_at: "2026-12-15T01:07:00Z", result_summary: { status: "completed" } },
      ],
    }),
    QA_UID,
  );
  assertEquals(state.gmail, { connected: false }, "the newest observation is the refusal, not the old read");
});

Deno.test("a read after a refusal puts it back to connected", async () => {
  harness({}, { accounts: 1 });
  const state = await readConnectionState(
    service({
      toolRows: [
        { tool_name: "gmail.find", completed_at: "2026-12-17T10:00:00Z", result_summary: { status: "completed" } },
        { tool_name: "gmail.search", completed_at: "2026-12-17T09:00:00Z", result_summary: { reason: "not_connected" } },
      ],
    }),
    QA_UID,
  );
  assertEquals(state.gmail, { connected: true });
});

Deno.test("a refusal on one toolkit leaves the others alone", async () => {
  harness({}, { accounts: 1 });
  const state = await readConnectionState(
    service({
      toolRows: [
        { tool_name: "gmail.search", completed_at: "2026-12-17T09:00:00Z", result_summary: { reason: "not_connected" } },
        { tool_name: "calendar.list_events", completed_at: "2026-12-16T09:00:00Z", result_summary: { status: "completed" } },
      ],
    }),
    QA_UID,
  );
  assertEquals(state.gmail, { connected: false });
  assertEquals(state.googlecalendar, { connected: true });
});

Deno.test("no completed read is unknown, never 'not connected'", async () => {
  harness({}, { accounts: 3 });
  const state = await readConnectionState(service({ toolRows: [] }), QA_UID);
  assert(!("gmail" in state), "nothing was read, so nothing may be claimed about his account");
  assert(!("googledrive" in state));
});

Deno.test("GitHub is answered by our own store, and the vendor is never asked about it", async () => {
  const h = harness({}, { accounts: 1 });
  const state = await readConnectionState(service({ github: true, toolRows: [{ tool_name: "gmail.find" }] }), QA_UID);
  assertEquals(state.github, { connected: true });
  assertEquals(state.gmail, { connected: true }, "the Google toolkits come from our own record");
  assertEquals(vendorStatusCalls(h.calls), [], "no toolkit is asked of the vendor, github least of all");
});

Deno.test("a failed GitHub read is unknown, never 'not connected'", async () => {
  harness({}, { accounts: 1 });
  const state = await readConnectionState(service({ github: "error", toolRows: [{ tool_name: "gmail.find" }] }), QA_UID);
  assert(!("github" in state), "a broken read must leave github absent, so the block says unknown");
  assertEquals(state.gmail, { connected: true }, "one side failing does not take the other side with it");
});

Deno.test("a store that refuses the read leaves Google unknown and GitHub still answered", async () => {
  harness({}, { accounts: 1 });
  const state = await readConnectionState(service({ github: true, toolRows: "error" }), QA_UID);
  assertEquals(state.github, { connected: true }, "GitHub does not depend on the tool log");
  assert(!("gmail" in state), "a failed local read is unknown, not an empty answer");
});

Deno.test("a runtime with no store handle leaves Google unknown instead of throwing", async () => {
  harness({}, { accounts: 1 });
  const state = await readConnectionState(service({ store: false }), QA_UID);
  assert(!("gmail" in state));
});
