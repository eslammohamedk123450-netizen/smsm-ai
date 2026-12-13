// Three planted failures, one per guard the registration endpoints now carry. Each test names the
// guard it covers and what removing that guard looks like, so a reviewer can reproduce the red.
//
//   deno test --allow-env supabase/functions/_shared/github_app_owner_test.ts

import { assertEquals } from "jsr:@std/assert@1";
import { registrationGate } from "./github_app_owner.ts";

const OWNER = "f980820b-f59d-453c-9df8-2b9afc695c74";

// Planted failure 1: an unauthenticated start.
// Remove the `if (!input.callerUserId) return deny("owner_only")` line and this test fails, because
// a caller who proved nothing would be handed a manifest and a github.com/settings/apps/new link.
Deno.test("start refuses a caller with no session", () => {
  const decision = registrationGate("start", {
    configured: false,
    ownerUserId: OWNER,
    callerUserId: null,
    callerAdmitted: false,
  });
  assertEquals(decision, { allowed: false, reason: "owner_only" });
});

// Planted failure 2: an unauthenticated finish.
// The finish endpoint writes the app's client secret and private key. Remove the same guard and a
// stranger who holds a code and a state of their own minting can complete a registration.
Deno.test("finish refuses a caller with no session", () => {
  const decision = registrationGate("finish", {
    configured: false,
    ownerUserId: OWNER,
    callerUserId: null,
    callerAdmitted: false,
  });
  assertEquals(decision, { allowed: false, reason: "owner_only" });
});

// Planted failure 3: a second registration against an existing app.
// Remove the `if (input.configured) return deny("already_configured")` line and an authenticated
// caller can replace the registered app; the row upsert would take the new app id and secrets.
Deno.test("finish refuses a second registration once an app is registered", () => {
  const decision = registrationGate("finish", {
    configured: true,
    ownerUserId: OWNER,
    callerUserId: OWNER,
    callerAdmitted: true,
  });
  assertEquals(decision, { allowed: false, reason: "already_configured" });
});

Deno.test("start refuses once an app is registered, even for the owner", () => {
  const decision = registrationGate("start", {
    configured: true,
    ownerUserId: OWNER,
    callerUserId: OWNER,
    callerAdmitted: true,
  });
  assertEquals(decision, { allowed: false, reason: "already_configured" });
});

Deno.test("a signed-in stranger is not the owner", () => {
  const decision = registrationGate("start", {
    configured: false,
    ownerUserId: OWNER,
    callerUserId: "00000000-0000-4000-8000-000000000000",
    callerAdmitted: true,
  });
  assertEquals(decision, { allowed: false, reason: "owner_only" });
});

// Planted failure 4: an owner id that is not an admitted profile.
// Remove the `if (!input.callerAdmitted) return deny("owner_only")` line and this test fails: a
// session carrying the owner's id but no admitted row would be treated as the owner.
Deno.test("the owner's id with no admitted profile is refused", () => {
  const decision = registrationGate("finish", {
    configured: false,
    ownerUserId: OWNER,
    callerUserId: OWNER,
    callerAdmitted: false,
  });
  assertEquals(decision, { allowed: false, reason: "owner_only" });
});

Deno.test("the owner's own admitted session is allowed while nothing is registered", () => {
  const decision = registrationGate("start", {
    configured: false,
    ownerUserId: OWNER,
    callerUserId: OWNER,
    callerAdmitted: true,
  });
  assertEquals(decision, { allowed: true, userId: OWNER });
});
