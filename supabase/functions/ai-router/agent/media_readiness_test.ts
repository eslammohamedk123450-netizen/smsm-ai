import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { imageStateUnknownReply, mediaReadiness } from "./media_readiness.ts";

Deno.test("an active row is ready and an empty catalog is off", async () => {
  assertEquals(await mediaReadiness(async () => true), "ready");
  assertEquals(await mediaReadiness(async () => false), "off");
});

Deno.test("a lookup that could not tell is unknown, never off", async () => {
  assertEquals(await mediaReadiness(async () => null), "unknown");
  assertEquals(await mediaReadiness(async () => {
    throw new Error("catalog query failed: timeout");
  }), "unknown");
});

Deno.test("the unknown sentence says the check failed and asks again, and never that the feature is off", () => {
  const reply = imageStateUnknownReply(true);
  assertEquals(reply.includes("مش متفعّل"), false);
  assertEquals(reply.includes("متفعل"), false);
  assert(reply.includes("تاني"), "it must ask again");
  assertEquals(/error|فشل|provider|model|catalog|\d/.test(reply), false);
});

Deno.test("a failed catalog query does not switch the picture tool off", async () => {
  // The picture branch that used to read the three states is gone with the picture decision, and the
  // capability gate reads the catalog instead. The gate's rule is the one this file used to protect:
  // a failed query is not an empty catalog. It is carried into policyFacts as imageCatalogKnown and
  // the gate allows the tool on unknown, so the person never hears "pictures are off" from a timeout.
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  assert(source.includes("imageCatalogKnown = !mediaModels.error;"), "a query error must not read as an empty catalog");
  const gate = await Deno.readTextFile(new URL("./routing_policy.ts", import.meta.url));
  assert(
    gate.includes("if (facts.imageCatalogKnown === false) return allow(capability);"),
    "unknown must be allowed, not denied, in the image gate",
  );
});
