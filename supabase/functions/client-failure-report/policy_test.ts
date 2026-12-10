// supabase/functions/client-failure-report/policy_test.ts
//
// The rule this file guards: the app may only report a shape, never a story, and the shape is small
// enough that a forged or flooded report cannot turn the cause table into a place to write anything.

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  CLIENT_FAILURE_CODES,
  DAY_CAP,
  GLOBAL_HOUR_CAP,
  HOUR_CAP,
  limitReached,
  parseReport,
  PLATFORMS,
  reportRow,
  RETENTION_DAYS,
  SURFACES,
} from "./policy.ts";

const good = {
  code: "timeout",
  surface: "chat",
  platform: "ios",
  app_version: "2.1.0",
};

Deno.test("a well-formed report is accepted and nothing else is", () => {
  const parsed = parseReport(good);
  assertEquals(parsed.ok, true);

  for (const code of CLIENT_FAILURE_CODES) {
    assertEquals(parseReport({ ...good, code }).ok, true, `${code} should be accepted`);
  }
  for (const surface of SURFACES) {
    assertEquals(parseReport({ ...good, surface }).ok, true, `${surface} should be accepted`);
  }
  for (const platform of PLATFORMS) {
    assertEquals(parseReport({ ...good, platform }).ok, true, `${platform} should be accepted`);
  }
});

Deno.test("a code outside the list is refused, so no client can write free text into a code column", () => {
  for (const code of ["", "TIMEOUT", "the model said something odd", "x".repeat(200), "0"]) {
    assertEquals(parseReport({ ...good, code }).ok, false, `${code} should be refused`);
  }
  // Padding is trimmed rather than refused: a stray space is a sloppy client, not a forgery, and the
  // stored value is the closed code either way.
  const padded = parseReport({ ...good, code: " timeout " });
  assertEquals(padded.ok, true);
  if (padded.ok) assertEquals(padded.value.code, "timeout");
});

Deno.test("a bad surface, platform or version is refused rather than stored", () => {
  assertEquals(parseReport({ ...good, surface: "settings" }).ok, false);
  assertEquals(parseReport({ ...good, platform: "windows" }).ok, false);
  for (const app_version of ["", "v2", "2.1.0.4.9", "2.1.0-beta-extra-long-tail-xx", "two.one"]) {
    assertEquals(parseReport({ ...good, app_version }).ok, false, `${app_version} should be refused`);
  }
  assertEquals(parseReport({ ...good, app_version: "2.1" }).ok, true);
  assertEquals(parseReport({ ...good, app_version: "2.1.0-beta.2" }).ok, true);
});

Deno.test("the two hints are hints: a bad one is dropped, never stored and never trusted", () => {
  const noHints = parseReport({ ...good });
  assertEquals(noHints.ok, true);
  if (noHints.ok) {
    assertEquals(noHints.value.requestId, null);
    assertEquals(noHints.value.occurredAt, null);
  }
  const bad = parseReport({ ...good, request_id: "not-a-uuid", occurred_at: "yesterday-ish" });
  assertEquals(bad.ok, true);
  if (bad.ok) {
    assertEquals(bad.value.requestId, null);
    assertEquals(bad.value.occurredAt, null);
  }
  const real = parseReport({ ...good, request_id: "d6d6d10a-b3f1-4a1b-b767-03962e542cf3", occurred_at: "2026-12-10T09:57:41Z" });
  assertEquals(real.ok, true);
  if (real.ok) {
    assertEquals(real.value.requestId, "d6d6d10a-b3f1-4a1b-b767-03962e542cf3");
    assertEquals(real.value.occurredAt, "2026-12-10T09:57:41.000Z");
  }
});

Deno.test("the row takes its account from the caller and never from the body", () => {
  const parsed = parseReport({ ...good, user_id: "00000000-0000-4000-8000-000000000000" });
  assertEquals(parsed.ok, true);
  if (!parsed.ok) return;
  const row = reportRow("11111111-1111-4111-8111-111111111111", parsed.value);
  assertEquals(row.user_id, "11111111-1111-4111-8111-111111111111");
  // Nothing from the body beyond the closed shape reaches the table.
  assertEquals(Object.keys(row).sort(), [
    "app_version",
    "code",
    "occurred_at",
    "platform",
    "request_id",
    "surface",
    "user_id",
  ]);
});

Deno.test("the limits are the design: twenty an hour, two hundred a day", () => {
  assertEquals(HOUR_CAP, 20);
  assertEquals(DAY_CAP, 200);
  assertEquals(RETENTION_DAYS, 30);
  assertEquals(limitReached(0, 0), null);
  assertEquals(limitReached(HOUR_CAP - 1, DAY_CAP - 1), null);
  assertEquals(limitReached(HOUR_CAP, 30), "hour");
  assertEquals(limitReached(0, DAY_CAP), "day");
  assertEquals(limitReached(HOUR_CAP, DAY_CAP), "day");
  assertEquals(GLOBAL_HOUR_CAP > HOUR_CAP, true);
});
