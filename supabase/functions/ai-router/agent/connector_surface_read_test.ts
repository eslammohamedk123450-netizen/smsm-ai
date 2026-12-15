// The connector read surface: a fact about the account, and the two checks a model's choice still needs.
//
// The file named connector_surface_test.ts next door belongs to the routing gate and is not this one:
// it was here first and this file has its own name so it cannot overwrite it.
//
// The five decisions this replaces were word matchers. The test that matters most is the first one: a
// mailbox request phrased in a way no list expected still gets the mailbox offered, because nothing
// here reads the sentence at all.

import { assertEquals, assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { connectorCallToolkits, connectorSurface, connectorToolNote } from "./connector_surface.ts";

Deno.test("the surface is the account's connections, and nothing else", () => {
  const none = connectorSurface([]);
  assertEquals(none.toolkits, []);
  assertEquals([none.read, none.readMultiple, none.write], [false, false, false]);

  const one = connectorSurface(["gmail"]);
  assertEquals(one.toolkits, ["gmail"]);
  assertEquals([one.read, one.readMultiple, one.write], [true, false, true]);

  // Two apps open the multi-read. GitHub is our own app and the calendar is reached by its own skills,
  // so neither is a connector surface even when the account has them.
  const two = connectorSurface(["gmail", "github", "googledrive", "googlecalendar"]);
  assertEquals(two.toolkits, ["gmail", "googledrive"]);
  assertEquals(two.readMultiple, true);
});

Deno.test("a call naming an app the account has is accepted, whatever the sentence said", () => {
  const surface = connectorSurface(["gmail"]);
  const call = connectorCallToolkits({ toolkit: "gmail", limit: 3 }, surface);
  assertEquals(call.ok, true);
  if (call.ok) assertEquals(call.toolkits, ["gmail"]);
});

Deno.test("a call naming an app the account does not have is answered with what it does have", () => {
  const surface = connectorSurface(["gmail"]);
  const call = connectorCallToolkits({ toolkit: "googledrive" }, surface);
  assertEquals(call.ok, false);
  if (!call.ok) {
    assertEquals(call.reason, "not_connected");
    assert(call.reply.includes("درايف"), "the reply names the app it refused");
    assert(call.reply.includes("جيميل"), "and the app that is actually there");
  }
});

Deno.test("an app that does not exist at all is refused as unknown, not as not connected", () => {
  const call = connectorCallToolkits({ toolkit: "outlook" }, connectorSurface(["gmail"]));
  assertEquals(call.ok, false);
  if (!call.ok) assertEquals(call.reason, "unknown_toolkit");
});

Deno.test("no app connected means no read, and the sentence says so", () => {
  const call = connectorCallToolkits({ toolkit: "gmail" }, connectorSurface([]));
  assertEquals(call.ok, false);
  if (!call.ok) assertEquals(call.reason, "no_app_connected");
});

Deno.test("a multi-read needs two apps, and a repeated app is one app", () => {
  const surface = connectorSurface(["gmail", "googledrive"]);
  assertEquals(connectorCallToolkits({ toolkits: ["gmail"] }, surface, { multiple: true }).ok, false);
  const two = connectorCallToolkits({ toolkits: ["gmail", "googledrive"] }, surface, { multiple: true });
  assertEquals(two.ok, true);
  // A repeated app is one app, not two.
  assertEquals(connectorCallToolkits({ toolkits: ["gmail", "gmail"] }, surface, { multiple: true }).ok, false);
  const repeated = connectorCallToolkits(
    { toolkits: ["gmail", "googledrive", "gmail", "gmail"] },
    connectorSurface(["gmail", "googledrive"]),
    { multiple: true },
  );
  assertEquals(repeated.ok, true, "duplicates collapse before the count is judged");
  if (repeated.ok) assertEquals(repeated.toolkits, ["gmail", "googledrive"]);
});

Deno.test("the tool note names the apps that exist, and says nothing when none does", () => {
  assertEquals(connectorToolNote(connectorSurface([])).includes("مفيش تطبيق متوصل"), true);
  const note = connectorToolNote(connectorSurface(["gmail", "googledrive"]));
  assert(note.includes("جيميل") && note.includes("درايف"), "the note lists both apps");
});
