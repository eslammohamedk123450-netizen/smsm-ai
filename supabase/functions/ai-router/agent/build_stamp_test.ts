// What the turn's metadata says about the build that answered it, and what it refuses to say.
//
// The guard is not "the key exists". It is that build_sha is only ever this process's own build, and
// that the ledger's row never fills it. Each test below plants the case it prevents.

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildStampMetadata, forgetBuildStamp, readBuildStamp } from "./build_stamp.ts";

function envWith(pairs: Record<string, string>) {
  return { get: (key: string) => pairs[key] };
}

const NO_ENV = envWith({});

function ledgerClient(rows: unknown[] | { error: string }, asked?: string[]) {
  return {
    from(table: string) {
      asked?.push(table);
      const chain = {
        select() { return chain; },
        eq(column: string, value: unknown) { asked?.push(`${table}.${column}=${value}`); return chain; },
        order() { return chain; },
        limit() { return chain; },
        async maybeSingle() {
          if (!Array.isArray(rows)) return { data: null, error: { message: rows.error } };
          return { data: rows[0] ?? null, error: null };
        },
      };
      return chain;
    },
  };
}

Deno.test("the environment is this process's build, and the ledger is not asked", async () => {
  forgetBuildStamp();
  const asked: string[] = [];
  const stamp = await readBuildStamp(
    ledgerClient([{ version: 1, sha: "ledger" }], asked),
    "ai-router",
    1_000,
    envWith({ AI_ROUTER_BUILD_SHA: "aa58e3c4", AI_ROUTER_BUILD_VERSION: "694" }),
  );
  assertEquals(stamp, {
    build_version: 694,
    build_sha: "aa58e3c4",
    deploy_version: null,
    deploy_sha: null,
    build_stamp_source: "env",
  });
  assertEquals(asked, [], "no ledger read when the process knows its own build");
});

Deno.test("an environment with no version still names its sha and leaves the version null", async () => {
  forgetBuildStamp();
  const stamp = await readBuildStamp(
    ledgerClient([]),
    "ai-router",
    1_000,
    envWith({ AI_ROUTER_BUILD_SHA: "aa58e3c4", AI_ROUTER_BUILD_VERSION: "not-a-number" }),
  );
  assertEquals(stamp.build_sha, "aa58e3c4");
  assertEquals(stamp.build_version, null);
  assertEquals(stamp.build_stamp_source, "env");
});

Deno.test("with no environment the ledger row is named as the ledger, and never fills the build fields", async () => {
  forgetBuildStamp();
  const stamp = await readBuildStamp(ledgerClient([{ version: 693, sha: "41291e55" }]), "ai-router", 1_000, NO_ENV);
  assertEquals(stamp, {
    build_version: null,
    build_sha: null,
    deploy_version: 693,
    deploy_sha: "41291e55",
    build_stamp_source: "deploy_log",
  });
});

Deno.test("a failed ledger read is unknown, not a number", async () => {
  forgetBuildStamp();
  const stamp = await readBuildStamp(ledgerClient({ error: "permission denied" }), "ai-router", 1_000, NO_ENV);
  assertEquals(stamp.build_stamp_source, "unknown");
  assertEquals([stamp.build_version, stamp.build_sha, stamp.deploy_version, stamp.deploy_sha], [null, null, null, null]);
});

Deno.test("no ledger row is unknown, not a default", async () => {
  forgetBuildStamp();
  const stamp = await readBuildStamp(ledgerClient([]), "ai-router", 1_000, NO_ENV);
  assertEquals(stamp.build_stamp_source, "unknown");
  assertEquals(stamp.deploy_version, null);
});

Deno.test("a row with the wrong shape is null per field, not coerced", async () => {
  forgetBuildStamp();
  const stamp = await readBuildStamp(ledgerClient([{ version: "693", sha: "" }]), "ai-router", 1_000, NO_ENV);
  assertEquals(stamp.build_stamp_source, "deploy_log");
  assertEquals([stamp.deploy_version, stamp.deploy_sha], [null, null]);
});

Deno.test("a build sha is never claimed without the environment behind it", async () => {
  forgetBuildStamp();
  const fromLedger = await readBuildStamp(ledgerClient([{ version: 693, sha: "41291e55" }]), "ai-router", 1_000, NO_ENV);
  assertEquals(fromLedger.build_stamp_source === "env" || fromLedger.build_sha === null, true);

  const fromEnv = await readBuildStamp(
    ledgerClient([]),
    "ai-router",
    2_000,
    envWith({ AI_ROUTER_BUILD_SHA: "aa58e3c4", AI_ROUTER_BUILD_VERSION: "694" }),
  );
  assertEquals(fromEnv.build_stamp_source, "env");
});

Deno.test("a good ledger read is cached for a minute, and a failure is not", async () => {
  forgetBuildStamp();
  let reads = 0;
  const counting = (rows: unknown[]) => {
    const client = ledgerClient(rows);
    const from = client.from;
    client.from = (table: string) => {
      reads += 1;
      return from(table);
    };
    return client;
  };

  await readBuildStamp(counting([{ version: 693, sha: "41291e55" }]), "ai-router", 1_000, NO_ENV);
  const second = await readBuildStamp(counting([{ version: 694, sha: "beef" }]), "ai-router", 30_000, NO_ENV);
  assertEquals(second.deploy_version, 693, "inside the minute the cached row answers");
  assertEquals(reads, 1, "and the ledger was not asked again");

  const later = await readBuildStamp(counting([{ version: 694, sha: "beef" }]), "ai-router", 90_000, NO_ENV);
  assertEquals(later.deploy_version, 694, "after the minute it asks again");

  forgetBuildStamp();
  await readBuildStamp(ledgerClient({ error: "down" }), "ai-router", 100_000, NO_ENV);
  const retried = await readBuildStamp(counting([{ version: 695, sha: "cafe" }]), "ai-router", 110_000, NO_ENV);
  assertEquals(retried.deploy_version, 695, "a failure is retried, not remembered");
});

Deno.test("the bundle's own constant is the build, and nothing is asked or read", async () => {
  forgetBuildStamp();
  const asked: string[] = [];
  const stamp = await readBuildStamp(
    ledgerClient([{ version: 1, sha: "ledger" }], asked),
    "ai-router",
    1_000,
    envWith({ AI_ROUTER_BUILD_SHA: "envsha" }),
    "aa58e3c4",
  );
  assertEquals(stamp, {
    build_version: null,
    build_sha: "aa58e3c4",
    deploy_version: null,
    deploy_sha: null,
    build_stamp_source: "bundle",
  });
  assertEquals(asked, [], "the ledger is not asked when the bundle says who it is");
});

Deno.test("an unbuilt bundle falls through to the environment, then to the ledger", async () => {
  forgetBuildStamp();
  const viaEnv = await readBuildStamp(ledgerClient([]), "ai-router", 1_000, envWith({ AI_ROUTER_BUILD_SHA: "envsha" }), "unknown");
  assertEquals([viaEnv.build_stamp_source, viaEnv.build_sha], ["env", "envsha"]);

  forgetBuildStamp();
  const viaLedger = await readBuildStamp(ledgerClient([{ version: 693, sha: "41291e55" }]), "ai-router", 1_000, NO_ENV, "unknown");
  assertEquals([viaLedger.build_stamp_source, viaLedger.build_sha], ["deploy_log", null]);
});

Deno.test("a build sha is never claimed from the ledger", async () => {
  forgetBuildStamp();
  const fromLedger = await readBuildStamp(ledgerClient([{ version: 693, sha: "41291e55" }]), "ai-router", 1_000, NO_ENV, "unknown");
  assertEquals(fromLedger.build_stamp_source === "deploy_log" && fromLedger.build_sha === null, true);
});

Deno.test("the metadata names every field, and null stays null", () => {
  assertEquals(buildStampMetadata({
    build_version: null,
    build_sha: null,
    deploy_version: 693,
    deploy_sha: "41291e55",
    build_stamp_source: "deploy_log",
  }), {
    build_version: null,
    build_sha: null,
    deploy_version: 693,
    deploy_sha: "41291e55",
    build_stamp_source: "deploy_log",
  });
});
