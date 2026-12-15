// The surface is decided by the caller's credential, never by the body.
//
// On 15 Dec a document row was written with source "document" - a value no function in this repo
// sends - so the router believed a body that claimed a surface it could not be, and a text turn
// ended up filing a 1,020-character "document" in a conversation it did not arrive in.
import { assertEquals } from "jsr:@std/assert@1";
import { surfaceForCaller } from "./index.ts";

Deno.test("a body cannot name a surface the credential does not allow", () => {
  // A person's own session speaks for Telegram, the app and the site, and for nothing else.
  assertEquals(surfaceForCaller({ internal: false, header: null, bodySurface: "document" }), null);
  // The internal worker key speaks for the worker and the Telegram channel.
  assertEquals(surfaceForCaller({ internal: true, header: null, bodySurface: "document" }), null);
});

Deno.test("a body that disagrees with the header is refused rather than believed", () => {
  assertEquals(surfaceForCaller({ internal: false, header: "site", bodySurface: "app" }), null);
  assertEquals(surfaceForCaller({ internal: false, header: "telegram", bodySurface: "app" }), null);
});

Deno.test("the credential's own surfaces still pass, and a silent caller gets a default", () => {
  assertEquals(surfaceForCaller({ internal: false, header: "telegram", bodySurface: "telegram" }), "telegram");
  assertEquals(surfaceForCaller({ internal: false, header: null, bodySurface: "site" }), "site");
  assertEquals(surfaceForCaller({ internal: false, header: null, bodySurface: null }), "app");
  assertEquals(surfaceForCaller({ internal: true, header: null, bodySurface: null }), "worker");
});
