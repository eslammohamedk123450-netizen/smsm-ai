import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { imageStateUnknownReply, mediaReadiness } from "./media_readiness.ts";
import { imageAttemptFailedReply } from "./image_attempt.ts";
import { imageUnavailableReply } from "./pre_route.ts";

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
  // Three states, three sentences: none of them stands in for another.
  assert(reply !== imageUnavailableReply(true));
  assert(reply !== imageAttemptFailedReply(true));
});

Deno.test("the image route tells the three states apart, and a query error never reaches the off sentence", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  // A failed query returns null, so readiness reads it as unknown rather than as an empty catalog.
  assert(source.includes("if (error) return null;"), "a query error must not read as an empty catalog");
  assert(source.includes("mediaReadiness(async () =>"), "the catalog lookup must go through mediaReadiness");
  assert(source.includes('readiness === "unknown"'), "the unknown state needs its own branch");
  const unknownAt = source.indexOf('"pre_route:image_state_unknown"');
  assert(unknownAt > 0, "the unknown route must exist");
  const unknownBranch = source.slice(Math.max(0, unknownAt - 400), unknownAt);
  assert(unknownBranch.includes("imageStateUnknownReply"), "the unknown route answers with its own sentence");
  assertEquals(unknownBranch.includes("imageUnavailableReply"), false);
  // The off sentence stays, and stays on the branch where the catalog really holds no active row.
  const offAt = source.indexOf('"pre_route:image_unavailable"');
  assert(offAt > 0, "the switched-off route must still exist");
  assert(source.slice(Math.max(0, offAt - 400), offAt).includes("imageUnavailableReply"));
  assert(offAt > unknownAt, "the off branch must be the fallthrough after unknown");
});
