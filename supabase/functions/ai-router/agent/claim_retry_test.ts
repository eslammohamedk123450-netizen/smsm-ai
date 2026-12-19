// A claim about a read may be settled by doing the read; a claim about a send may not be settled by
// sending. Measured 19 Dec on the Wikipedia turn: the draft said the tool came back empty and no call
// existed, so the repair is a call - but the same shape on «بعتّ الإيميل» must never call a sender.

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { retryableClaim, unbackedClaimFamilies } from "./reviewer_claims.ts";

const READ_CLAIM = "فتحت الصفحة ومفيش محتوى.";
const SEND_CLAIM = "بعتت الإيميل لصاحبك.";

Deno.test("a read claim with no trace names the family and is safe to retry", () => {
  const claims = unbackedClaimFamilies(READ_CLAIM, []);
  assertEquals(claims.length, 1);
  assertEquals(claims[0].acts, false);
  assertEquals(claims[0].kind, "read");
  assertEquals(retryableClaim(READ_CLAIM, [])?.kind, "read");
});

Deno.test("a send claim with no trace is never retryable", () => {
  const claims = unbackedClaimFamilies(SEND_CLAIM, []);
  assertEquals(claims.length, 1);
  assertEquals(claims[0].acts, true);
  assertEquals(retryableClaim(SEND_CLAIM, []), null);
});

Deno.test("a claim backed by a tool that ran is not a claim", () => {
  assertEquals(unbackedClaimFamilies(READ_CLAIM, [{ tool: "reading.link_summary", result: "…" }]), []);
  assertEquals(unbackedClaimFamilies(SEND_CLAIM, [{ tool: "gmail.send", result: "ok" }]), []);
});

Deno.test("a denial after a tool ran is the truth, not a claim", () => {
  assertEquals(unbackedClaimFamilies("فتحت الصفحة ومفيش محتوى.", [{ tool: "web.search", result: "…" }]).length, 0);
});
