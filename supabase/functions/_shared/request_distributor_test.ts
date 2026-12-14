import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  createDistributor,
  createUsageLedger,
  headroomOf,
  rankCandidates,
  vaultHeadroom,
  windowHeadroom,
} from "./request_distributor.ts";
import { hasKnownLimit, limitsFor } from "./service_limits.ts";
import { SERVICE_SLOTS, serviceKeyChain, type ServiceCandidate } from "./service_keys.ts";

const noEnv = { get: () => undefined };

function candidate(slotKey: string, service: string, overrides: Partial<ServiceCandidate> = {}): ServiceCandidate {
  return { slotKey, actionKey: "read", service, usesCount: 0, maxUses: 500, lastUsedAt: null, ...overrides };
}

Deno.test("limits: a verified number is recorded with its source and the date it was checked", () => {
  const groq = limitsFor("groq");
  assertEquals(groq.rpm, 20);
  assertEquals(groq.rpd, 2000);
  assertEquals(groq.cost, "free");
  assertEquals(groq.verifiedAt, "2026-12-14");
  assertEquals(groq.source.startsWith("https://console.groq.com"), true);
  assertEquals(hasKnownLimit("groq"), true);
});

Deno.test("limits: a service nobody published a number for says so instead of guessing", () => {
  const deepgram = limitsFor("deepgram");
  assertEquals(deepgram.rpm, null);
  assertEquals(deepgram.rpd, null);
  assertEquals(deepgram.verifiedAt, null);
  assertEquals(hasKnownLimit("deepgram"), false);
  const unknown = limitsFor("some-service-nobody-knows");
  assertEquals(unknown.rpm, null);
  assertEquals(unknown.cost, "already_paid");
  // unitNote is null unless the service says what its number counts; an unknown service does say so.
  assertEquals(unknown.unitNote === null ? "" : unknown.unitNote, "no limit is published for this service, so none is assumed");
});

Deno.test("headroom: an unused window is full, a spent one is empty, an unknown one is left out", () => {
  assertEquals(windowHeadroom(0, 20), 1);
  assertEquals(windowHeadroom(10, 20), 0.5);
  assertEquals(windowHeadroom(20, 20), 0);
  assertEquals(windowHeadroom(25, 20), 0);
  assertEquals(windowHeadroom(5, null), null);
  assertEquals(vaultHeadroom({ usesCount: 0, maxUses: 100 }), 1);
  assertEquals(vaultHeadroom({ usesCount: 50, maxUses: 100 }), 0.5);
  assertEquals(vaultHeadroom({ usesCount: 3, maxUses: 0 }), 1);
});

Deno.test("headroom: the tightest known window wins, and the vault ceiling is never beaten", () => {
  const ledger = createUsageLedger();
  const at = 1_000_000;
  // 18 of 20 in the last minute, and 450 of a 500-use vault ceiling.
  for (let index = 0; index < 18; index += 1) ledger.record("groq-1", at - 1_000);
  const tight = headroomOf(candidate("groq-1", "groq", { usesCount: 450 }), { ledger, at });
  assertEquals(tight.headroom, 0.1);
  assertEquals(tight.tier, "free");

  // A service with no published numbers cannot look emptier than the vault says it is.
  const unknown = headroomOf(candidate("deepgram-1", "deepgram", { usesCount: 9, maxUses: 10 }), { ledger, at });
  assertEquals(unknown.headroom, 0.1);
});

Deno.test("ranking: free capacity first, then the key furthest from its ceiling", () => {
  const ledger = createUsageLedger();
  const at = 1_000_000;
  for (let index = 0; index < 15; index += 1) ledger.record("groq-1", at - 500);
  const ranked = rankCandidates(
    [
      candidate("groq-1", "groq"),            // 15/20 in the minute: 0.25 left
      candidate("deepgram-1", "deepgram"),    // unknown limit, empty vault: 1
      candidate("assemblyai-1", "assemblyai"), // concurrency 5, unused: 1
    ],
    { ledger, at },
  );
  assertEquals(ranked.map((row) => row.slotKey), ["assemblyai-1", "deepgram-1", "groq-1"]);
  assertEquals(ranked[2].headroom, 0.25);
});

Deno.test("ranking: a key at its known ceiling is not chosen, and unknown is not treated as full", () => {
  const ledger = createUsageLedger();
  const at = 1_000_000;
  for (let index = 0; index < 20; index += 1) ledger.record("groq-1", at - 500);
  const ranked = rankCandidates([candidate("groq-1", "groq"), candidate("deepgram-1", "deepgram")], { ledger, at });
  assertEquals(ranked[0].slotKey, "deepgram-1");
  assertEquals(ranked[1].headroom, 0);
});

Deno.test("ranking: two keys with equal headroom take turns by last use", () => {
  const ledger = createUsageLedger();
  const at = 1_000_000;
  const ranked = rankCandidates(
    [
      candidate("speechify-1", "speechify", { lastUsedAt: "2026-12-14T02:00:00Z" }),
      candidate("speechify-2", "speechify", { lastUsedAt: "2026-12-14T01:00:00Z" }),
      candidate("speechify-3", "speechify", { lastUsedAt: null }),
    ],
    { ledger, at },
  );
  assertEquals(ranked.map((row) => row.slotKey), ["speechify-3", "speechify-2", "speechify-1"]);
});

/** A chain whose candidates are fixed and whose spends are recorded. */
function fakeChain(candidates: ServiceCandidate[], refused: string[] = []) {
  const spent: string[] = [];
  const chain = {
    slot: SERVICE_SLOTS.speechIn,
    candidates: () => Promise.resolve(candidates),
    spend: (row: ServiceCandidate) => {
      spent.push(row.slotKey);
      if (refused.includes(row.slotKey)) return Promise.resolve(null);
      return Promise.resolve({ key: `key-${row.slotKey}`, source: "vault" as const, service: row.service });
    },
    next: () => Promise.resolve(null),
  };
  return { chain, spent };
}

Deno.test("distributor: picks the best key, records the spend, and moves on when one is refused", async () => {
  const ledger = createUsageLedger();
  const distributor = createDistributor({ ledger, env: noEnv, at: 1_000_000 });
  const { chain, spent } = fakeChain(
    [candidate("groq-1", "groq"), candidate("deepgram-1", "deepgram")],
    ["deepgram-1"],
  );

  const first = await distributor.pick(chain);
  assertEquals(first?.key, "key-groq-1");
  // groq is at a known free ceiling after one use, so the next pick prefers the other account.
  const second = await distributor.pick(chain);
  assertEquals(second?.key, "key-groq-1");
  // The second pick tries the other account first (it has more room), is refused, and lands back on
  // the first: a refusal is a reason to try the next key, never a reason to fail the request.
  assertEquals(spent, ["groq-1", "deepgram-1", "groq-1"]);
});

Deno.test("distributor: a batch of parallel jobs lands on different keys", async () => {
  const ledger = createUsageLedger();
  const distributor = createDistributor({ ledger, env: noEnv, at: 1_000_000 });
  const { chain } = fakeChain([
    candidate("deepgram-1", "deepgram"),
    candidate("deepgram-2", "deepgram"),
    candidate("assemblyai-1", "assemblyai"),
  ]);

  const keys = await distributor.pickMany(chain, 3);
  assertEquals(keys.length, 3);
  assertEquals(new Set(keys.map((row) => row.service)).size >= 2, true);
  assertEquals(new Set(keys.map((row) => row.key)).size, 3);
});

Deno.test("distributor: when every key is spent, the family's environment key is the last resort", async () => {
  const ledger = createUsageLedger();
  const distributor = createDistributor({
    ledger,
    at: 1_000_000,
    env: { get: (key: string) => (key === "GROQ_API_KEY" ? "env-groq" : undefined) },
  });
  const { chain } = fakeChain([candidate("groq-1", "groq")], ["groq-1"]);
  const resolved = await distributor.pick(chain);
  assertEquals(resolved, { key: "env-groq", source: "env", service: "groq" });
});

Deno.test("ledger: each window counts only what falls inside it", () => {
  const ledger = createUsageLedger();
  const at = 10_000_000;
  ledger.record("k", at - 30_000);
  ledger.record("k", at - 3_000_000);
  ledger.record("k", at - 40_000_000);
  assertEquals(ledger.count("k", "minute", at), 1);
  assertEquals(ledger.count("k", "hour", at), 2);
  assertEquals(ledger.count("k", "day", at), 3);
});

Deno.test("distributor: an order can be inspected without spending anything", async () => {
  const ledger = createUsageLedger();
  const distributor = createDistributor({ ledger, env: noEnv, at: 1_000_000 });
  const { chain, spent } = fakeChain([candidate("tavily-1", "tavily"), candidate("exa-1", "exa")]);
  const order = await distributor.order(chain);
  assertEquals(order.map((row) => row.slotKey), ["exa-1", "tavily-1"]);
  assertEquals(spent.length, 0);
});

Deno.test("chain: candidates are listed without spending, and a spend of one is a real spend", async () => {
  const used: string[] = [];
  const client = {
    rpc: (fn: string, args: Record<string, unknown>) => {
      if (fn === "suly_service_vault_list") {
        return Promise.resolve({
          data: [{
            slot_key: "deepgram-1",
            label: "deepgram — owner@example.com",
            allowed_actions: ["read"],
            max_uses: 40,
            uses_count: 12,
            has_value: true,
            created_at: "2026-12-13T00:00:00Z",
            updated_at: "2026-12-13T00:00:00Z",
            last_used_at: "2026-12-14T00:30:00Z",
            description: null,
          }],
          error: null,
        });
      }
      used.push(String(args.p_slot_key));
      return Promise.resolve({ data: `key-${args.p_slot_key}`, error: null });
    },
  };

  const chain = await serviceKeyChain(client, "user-1", SERVICE_SLOTS.speechIn, { env: noEnv });
  const candidates = await chain.candidates();
  assertEquals(used, []);
  const deepgram = candidates.find((row) => row.slotKey === "deepgram-1");
  assertEquals(deepgram?.usesCount, 12);
  assertEquals(deepgram?.maxUses, 40);
  assertEquals(deepgram?.service, "deepgram");

  const resolved = await chain.spend(deepgram!);
  assertEquals(resolved?.key, "key-deepgram-1");
  assertEquals(used, ["deepgram-1"]);
});
