// What the turn's metadata says about the build that answered it.
//
// The guard is not "the key exists": it is that the value comes from the ledger and that a failure
// answers null rather than a number. Each test below plants the case it prevents.

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildStampMetadata, forgetBuildStamp, readBuildStamp } from "./build_stamp.ts";

function ledgerClient(rows: unknown[] | { error: string }, calls?: string[]) {
  return {
    from(table: string) {
      calls?.push(table);
      const chain = {
        select() { return chain; },
        eq(column: string, value: unknown) { calls?.push(`${table}.${column}=${value}`); return chain; },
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

Deno.test("the stamp is the newest ledger row for the slug", async () => {
  forgetBuildStamp();
  const calls: string[] = [];
  const stamp = await readBuildStamp(ledgerClient([{ version: 693, sha: "41291e55" }], calls), "ai-router", 1_000);
  assertEquals(stamp, { version: 693, sha: "41291e55" });
  // It asks the ledger, for this function, newest first - not a variable someone typed.
  assertEquals(calls.includes("deploy_log.slug=ai-router"), true);
});

Deno.test("a failed read is null, not a number", async () => {
  forgetBuildStamp();
  const stamp = await readBuildStamp(ledgerClient({ error: "permission denied" }), "ai-router", 1_000);
  assertEquals(stamp, { version: null, sha: null });
});

Deno.test("no row is null, not a default", async () => {
  forgetBuildStamp();
  const stamp = await readBuildStamp(ledgerClient([]), "ai-router", 1_000);
  assertEquals(stamp, { version: null, sha: null });
});

Deno.test("a row with the wrong shape is null per field, not coerced", async () => {
  forgetBuildStamp();
  const stamp = await readBuildStamp(ledgerClient([{ version: "693", sha: "" }]), "ai-router", 1_000);
  assertEquals(stamp, { version: null, sha: null });
});

Deno.test("a good read is cached for a minute, and a failed read is not", async () => {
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

  await readBuildStamp(counting([{ version: 693, sha: "41291e55" }]), "ai-router", 1_000);
  const second = await readBuildStamp(counting([{ version: 694, sha: "beef" }]), "ai-router", 30_000);
  assertEquals(second.version, 693, "inside the minute the cached row answers");
  assertEquals(reads, 1, "and the ledger was not asked again");

  const later = await readBuildStamp(counting([{ version: 694, sha: "beef" }]), "ai-router", 90_000);
  assertEquals(later.version, 694, "after the minute it asks again");

  forgetBuildStamp();
  await readBuildStamp(ledgerClient({ error: "down" }), "ai-router", 100_000);
  const retried = await readBuildStamp(counting([{ version: 695, sha: "cafe" }]), "ai-router", 110_000);
  assertEquals(retried.version, 695, "a failure is retried, not remembered");
});

Deno.test("the metadata names both fields, and null stays null", () => {
  assertEquals(buildStampMetadata({ version: 693, sha: "41291e55" }), { build_version: 693, build_sha: "41291e55" });
  assertEquals(buildStampMetadata({ version: null, sha: null }), { build_version: null, build_sha: null });
});
