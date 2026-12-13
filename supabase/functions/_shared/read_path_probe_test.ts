import { assert, assertEquals } from "jsr:@std/assert";
import { readPathProbeOn, readPathProbeRow } from "./read_path_probe.ts";

Deno.test("the probe is off unless the setting says on", () => {
  assertEquals(readPathProbeOn(null), false);
  assertEquals(readPathProbeOn(undefined), false);
  assertEquals(readPathProbeOn(""), false);
  assertEquals(readPathProbeOn("off"), false);
  assertEquals(readPathProbeOn("true"), false);
  assertEquals(readPathProbeOn("ON"), true);
  assertEquals(readPathProbeOn(" on "), true);
});

Deno.test("the probe row carries counts and flags, never his mail", () => {
  const row = readPathProbeRow({
    requestId: "req-1",
    connectorReadCompleted: true,
    composedChars: 0,
    recordsCount: 3,
    summaryRequested: true,
    summaryRan: true,
    summaryGuard: "unsupported_sentence",
    withheldBy: null,
    beforeChars: 42,
    afterChars: 42,
  });
  const serialized = JSON.stringify(row);
  assert(serialized.length < 400, "the probe row grew into something that could hold content");
  assertEquals(row.filter_changed, false);
  // The shape a failure is read from: a completed read with nothing composed from it.
  assertEquals(row.connector_read_completed, true);
  assertEquals(row.composed_chars, 0);
  assertEquals(row.records_count, 3);
  for (const key of Object.keys(row)) {
    assert(/^[a-z_]+$/.test(key), `unexpected key ${key}`);
  }
});
