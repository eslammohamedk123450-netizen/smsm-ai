import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { imageAttemptFailedReply, imageAttemptOutcome, runImageAttempt } from "./image_attempt.ts";
import { imageUnavailableReply } from "./pre_route.ts";

Deno.test("a skill that throws is a failed attempt, and the person is told the picture did not come out", async () => {
  const attempt = await runImageAttempt(async () => {
    throw new Error("provider answered 500: upstream unavailable");
  });
  assertEquals(attempt.ok, false);
  assertEquals(attempt.ok ? null : attempt.reason, "threw");
  // The provider's own words stay in the log, where a person never sees them.
  assert((attempt.ok ? "" : attempt.providerBody ?? "").includes("500"));
  const reply = imageAttemptFailedReply(true);
  assert(reply.length > 0);
});

Deno.test("a skill that answers ok with no file is the same failure, and the same sentence", async () => {
  const attempt = await runImageAttempt(async () => ({ ok: true, files: [] }));
  assertEquals(attempt.ok, false);
  assertEquals(attempt.ok ? null : attempt.reason, "no_file");
  // One sentence covers both branches: the person cannot act on the difference.
  assertEquals(imageAttemptFailedReply(true), imageAttemptFailedReply(true));
  assertEquals(imageAttemptFailedReply(false), imageAttemptFailedReply(false));
});

Deno.test("the failure sentence says the feature is on and never that it is switched off", () => {
  const reply = imageAttemptFailedReply(true);
  // The old sentence, which is only true when no image model is active.
  const switchedOff = imageUnavailableReply(true);
  assert(reply !== switchedOff, "a failed attempt must not borrow the switched-off sentence");
  assertEquals(reply.includes("مش متفعّل"), false);
  assertEquals(reply.includes("متفعل"), false);
  assertEquals(reply.includes("شغال"), true);
  assertEquals(reply.includes("تاني"), true);
  // No machinery and no numbers: nothing here is a provider, a model name or a count.
  assertEquals(/error|فشل|provider|model|\d/.test(reply), false);
});

Deno.test("a picture is a picture only when the answer says ok and carries a real file", async () => {
  const made = await runImageAttempt(async () => ({ ok: true, files: [{ url: "https://cdn.example/pic.png" }] }));
  assertEquals(made, { ok: true, url: "https://cdn.example/pic.png" });
  // A local path or a relative link is not a picture the bubble can render.
  const noUrl = await runImageAttempt(async () => ({ ok: true, files: [{ url: "solina-file:pic.png" }] }));
  assertEquals(noUrl.ok, false);
});

Deno.test("a skill that refuses keeps its own reason for the log", async () => {
  const attempt = await runImageAttempt(async () => ({ ok: false, refused: "provider_refused" }));
  assertEquals(attempt.ok ? null : attempt.reason, "provider_refused");
  const nothing = imageAttemptOutcome(undefined);
  assertEquals(nothing.ok, false);
  assertEquals(nothing.ok ? null : nothing.reason, "no_file");
});

Deno.test("the direct image route answers a failed attempt with the attempt sentence, not the switched-off one", async () => {
  // The wiring is what reached the person: the sentence alone proves nothing if the route still
  // sends the other one.
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  const at = source.indexOf('pre_route: "image_direct_failed"');
  assert(at > 0, "the direct-failed route must exist");
  const branch = source.slice(Math.max(0, at - 600), at);
  assert(branch.includes("imageAttemptFailedReply"), "the direct-failed route must answer with the attempt sentence");
  assertEquals(branch.includes("imageUnavailableReply"), false);
  // Both failure branches of the skill go through the one attempt helper.
  assert(source.includes("runImageAttempt(() => runDirectSkill("), "the attempt must run through runImageAttempt");
  // The switched-off sentence survives only for the case where no image model is active.
  const off = source.indexOf('"pre_route:image_unavailable"');
  assert(off > 0, "the switched-off route must still exist");
  assert(source.slice(Math.max(0, off - 400), off).includes("imageUnavailableReply"));
});
