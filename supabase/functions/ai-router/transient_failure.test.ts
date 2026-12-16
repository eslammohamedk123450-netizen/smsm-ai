import { deservesOneMoreAsk, isTransientStatus } from "./transient_failure.ts";

Deno.test("a busy provider earns one more ask, decided from the status", () => {
  for (const status of [429, 502, 503, 504]) {
    if (!deservesOneMoreAsk({ status })) throw new Error(`${status} must earn the retry`);
  }
});

Deno.test("a wrong request does not, whatever the provider calls it", () => {
  for (const status of [400, 401, 403, 404, 422]) {
    if (deservesOneMoreAsk({ status })) throw new Error(`${status} must not be retried`);
  }
});

Deno.test("a dropped connection is a fact with no status, and it earns one ask", () => {
  if (!deservesOneMoreAsk({ networkFailure: true })) throw new Error("a dropped socket must earn the retry");
});

Deno.test("no status and no network failure is not a reason to ask again", () => {
  if (deservesOneMoreAsk({})) throw new Error("an unexplained failure must not be retried blindly");
  if (isTransientStatus(undefined) || isTransientStatus(null)) throw new Error("a missing status is not transient");
});

Deno.test("the decision never reads a message: the same status from different wordings agrees", () => {
  // The old version parsed the words; this one cannot, because it is given no words at all.
  if (!isTransientStatus(503)) throw new Error("503 is busy whatever the body says");
});
