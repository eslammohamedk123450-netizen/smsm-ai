// The two predicates that decide whether a mailbox has already been read this turn.
//
// Both were wrong in the same way for as long as they existed, and the tests that were supposed to
// cover them asserted the string appeared in index.ts. These call the functions.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { connectorReadLanded, isConnectionProbe, sameServiceReadTool } from "./read_landed.ts";

/** Exactly what the connector branch returns for `connected_app.read`. */
const connectorRead = {
  status: "executed",
  toolkit: "gmail",
  tool: "GMAIL_FETCH_EMAILS",
  result: { data: { messages: [{ messageId: "1", sender: "a@example.com", subject: "one" }] } },
  analysis_context: { source: "gmail" },
};

Deno.test("a connector read that returned rows has landed", () => {
  assert(connectorReadLanded("connected_app.read", connectorRead), "the connector's own result must count as a read");
  assert(connectorReadLanded("connected_app.read_multiple", connectorRead), "a multi-read is the same answer");
});

Deno.test("the status probe is not a read, whatever it returns", () => {
  assert(!connectorReadLanded("connected_app.status", { status: "executed", gmail: { connected: true } }), "asking whether an app is linked is not reading it");
  assert(isConnectionProbe("connected_app.status"));
  assert(!isConnectionProbe("connected_app.read"), "the connector read must never be treated as a probe");
});

Deno.test("an empty mailbox is still a read; a failed one is not", () => {
  // "No messages" is an answer the mailbox gave: it counts, so the turn does not read the same
  // mailbox again looking for a different result.
  assert(connectorReadLanded("connected_app.read", { status: "executed", result: { data: { messages: [] } } }), "an empty list is still a read");
  assert(!connectorReadLanded("connected_app.read", { status: "unavailable", reason: "not_connected" }), "a failed read is not a read");
  assert(!connectorReadLanded("connected_app.read", { status: "rejected", reason: "request_tool_mismatch" }), "a refused call is not a read");
  assert(!connectorReadLanded("connected_app.read", null));
});

Deno.test("a skill's own result still counts, and its write siblings do not", () => {
  assert(connectorReadLanded("gmail.search", { ok: true, data: { messages: [{ id: "1" }] } }), "a skill read with rows has landed");
  assert(!connectorReadLanded("gmail.search", { ok: true, data: { messages: [] } }));
  assert(sameServiceReadTool("gmail.search", "gmail"), "a gmail read skill is the same service");
  assert(sameServiceReadTool("gmail.unread", "gmail"));
  assert(sameServiceReadTool("connected_app.read", "gmail"), "the connector read itself is a same-service read");
  assert(!sameServiceReadTool("gmail.send", "gmail"), "a send is not a read");
  assert(!sameServiceReadTool("gmail.create_draft", "gmail"), "a draft writes");
  assert(!sameServiceReadTool("googledrive.list", "gmail"), "another service is not the same service");
});
