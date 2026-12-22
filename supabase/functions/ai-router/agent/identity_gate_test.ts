// The three identity reads and the refusals they decide.
//
// What these tests hold: the reads are issued together (a client that counts its own calls sees three
// before the first one resolves), the owner row is read once, and the maintenance switch still keeps
// a non-admin out while letting the owner through. The last two are the ones a change here could
// quietly break, and nothing else in the tree covered maintenance_mode.

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { identityRefusal, readIdentity } from "./identity_gate.ts";

interface Call { table: string; resolved: boolean }

function client(rows: Record<string, { data?: unknown; error?: { message: string } | null }>, calls: Call[] = []) {
  return {
    from(table: string) {
      const entry: Call = { table, resolved: false };
      calls.push(entry);
      const chain = {
        select() { return chain; },
        eq() { return chain; },
        async maybeSingle() {
          entry.resolved = true;
          const row = rows[table] ?? { data: null, error: null };
          return { data: row.data ?? null, error: row.error ?? null };
        },
      };
      return chain;
    },
  };
}

Deno.test("the three reads are issued before any of them resolves", async () => {
  const calls: Call[] = [];
  const supabase = client({
    system_settings: { data: { value: "false" } },
    suly_profiles: { data: { is_banned: false, full_name: "x", admitted_at: "2026-01-01", gender: "male" } },
    suly_admins: { data: null },
  }, calls);

  const pending = readIdentity(supabase, "user-1");
  // Before anything is awaited, all three have already been asked for: that is the aggregation. The
  // fake answers inside `maybeSingle`, so what is held here is the issuing, not the answering.
  assertEquals(calls.map((call) => call.table).sort(), ["suly_admins", "suly_profiles", "system_settings"]);

  await pending;
  assertEquals(calls.length, 3, "the owner row is read once, not once per branch");
});

Deno.test("maintenance keeps a non-admin out and lets the owner through", () => {
  const base = { maintenanceSetting: { value: "true" }, maintenanceError: null };
  const nonAdmin = identityRefusal({
    ...base,
    profile: { is_banned: false, admitted_at: "2026-01-01" },
    profileError: null,
    ownerRow: null, ownerError: null,
  });
  assertEquals(nonAdmin?.status, 503);
  assertEquals(nonAdmin?.error.includes("الصيانة"), true);

  const owner = identityRefusal({
    ...base,
    profile: { is_banned: false, admitted_at: "2026-01-01" },
    profileError: null,
    ownerRow: { user_id: "user-1" }, ownerError: null,
  });
  assertEquals(owner, null);
});

Deno.test("a failed maintenance read is a 503 before anything else is judged", () => {
  const refusal = identityRefusal({
    maintenanceSetting: null,
    maintenanceError: { message: "down" },
    profile: { is_banned: false, admitted_at: "2026-01-01" },
    profileError: null,
    ownerRow: { user_id: "user-1" }, ownerError: null,
  });
  assertEquals(refusal?.status, 503);
  assertEquals(refusal?.error, "Could not validate service availability.");
});

Deno.test("the profile refusals keep their order and their codes", () => {
  const maintenanceOff = { maintenanceSetting: { value: "false" }, maintenanceError: null };
  assertEquals(identityRefusal({ ...maintenanceOff, profile: null, profileError: { message: "x" }, ownerRow: null, ownerError: null })?.status, 500);
  assertEquals(identityRefusal({ ...maintenanceOff, profile: null, profileError: null, ownerRow: null, ownerError: null })?.status, 403);
  assertEquals(identityRefusal({ ...maintenanceOff, profile: { is_banned: true, admitted_at: "2026-01-01" }, profileError: null, ownerRow: null, ownerError: null })?.status, 403);
  const notAdmitted = identityRefusal({ ...maintenanceOff, profile: { is_banned: false, admitted_at: null }, profileError: null, ownerRow: null, ownerError: null });
  assertEquals(notAdmitted?.code, "admission_required");
  assertEquals(identityRefusal({ ...maintenanceOff, profile: { is_banned: false, admitted_at: "2026-01-01" }, profileError: null, ownerRow: null, ownerError: null }), null);
});

Deno.test("an owner row that could not be read is a 503 that says so, not a closed service", () => {
  const logged: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { logged.push(args.map(String).join(" ")); };
  try {
    const refusal = identityRefusal({
      maintenanceSetting: { value: "true" },
      maintenanceError: null,
      profile: { is_banned: false, admitted_at: "2026-01-01" },
      profileError: null,
      ownerRow: null,
      ownerError: { message: "connection reset" },
    });
    assertEquals(refusal?.status, 503);
    assertEquals(refusal?.error, "Could not validate service availability.");
    assertEquals(
      logged.some((line) => line.includes("Maintenance admin check failed") && line.includes("connection reset")),
      true,
      "the failure was not logged, so it reads like a closed service",
    );
  } finally {
    console.error = original;
  }
});

Deno.test("a failed owner read travels from the query to the refusal", async () => {
  // The refusal above is only as good as what readIdentity hands it. A version of readIdentity that
  // dropped ownerError kept every other test green, because they build IdentityReads by hand - so this
  // one starts at the client and ends at the status, and the wire in between is what it holds.
  const reads = await readIdentity(client({
    system_settings: { data: { value: "true" } },
    suly_profiles: { data: { is_banned: false, admitted_at: "2026-01-01" } },
    suly_admins: { data: null, error: { message: "connection reset" } },
  }), "user-1");
  assertEquals(reads.ownerError?.message, "connection reset", "the read dropped the error on the way out");
  const refusal = identityRefusal(reads);
  assertEquals(refusal?.status, 503);
  assertEquals(refusal?.error, "Could not validate service availability.");
});
