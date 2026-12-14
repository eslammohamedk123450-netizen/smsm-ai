// Which key gets this request.
//
// A chain that hands back the next key in order spreads load only until the order is exhausted: the
// first key takes everything, then the second, and a provider's per-minute ceiling arrives as a
// surprise. The distributor asks a different question before every request - which of the keys this
// person has is furthest from its own limit right now - and answers with that one.
//
// What it uses, in this order of importance:
//   1. cost tier: free capacity before capacity that is already paid for, both before anything
//      metered. It never turns a paid tier on; it only chooses among keys that already exist.
//   2. headroom: the smallest of the known windows (requests per minute, hour, day, parallel jobs)
//      and the vault's own use ceiling. A window nobody published is left out of the minimum rather
//      than counted as empty or as full.
//   3. even spread: between two keys with the same headroom, the one used longest ago goes first.
//
// The ledger that makes this work is per isolate. It is a real limit on what can be known: two
// isolates do not see each other's counts, and the durable ceiling is the vault's own uses count,
// which every isolate does see. The ledger is the fast layer above it, not a replacement for it.
import { limitsFor, type CostTier } from "./service_limits.ts";
import type { ResolvedServiceKey, ServiceCandidate, ServiceKeyChain, ServiceSlot } from "./service_keys.ts";

export type LedgerWindow = "minute" | "hour" | "day";

export const WINDOW_MS: Record<LedgerWindow, number> = {
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
};

export type UsageLedger = {
  /** Count one spend of a key at `at`. */
  record(key: string, at: number): void;
  /** How many spends this key has had inside the window that ends at `at`. */
  count(key: string, window: LedgerWindow, at: number): number;
  /** Forget everything before `at` minus a day, so a long-lived isolate does not grow forever. */
  prune(at: number): void;
};

/** A sliding window over the last minute, hour and day, per key, in this isolate. */
export function createUsageLedger(): UsageLedger {
  const marks = new Map<string, number[]>();
  const prune = (at: number) => {
    const floor = at - WINDOW_MS.day;
    for (const [key, times] of marks) {
      const kept = times.filter((time) => time >= floor);
      if (kept.length === 0) marks.delete(key);
      else marks.set(key, kept);
    }
  };
  return {
    record(key: string, at: number) {
      const times = marks.get(key) ?? [];
      times.push(at);
      marks.set(key, times);
    },
    count(key: string, window: LedgerWindow, at: number) {
      const floor = at - WINDOW_MS[window];
      const times = marks.get(key);
      if (!times) return 0;
      let total = 0;
      for (const time of times) if (time >= floor) total += 1;
      return total;
    },
    prune,
  };
}

export type RankedCandidate = ServiceCandidate & {
  /** 0 means at a known ceiling, 1 means untouched. Unknown windows do not lower it. */
  headroom: number;
  tier: CostTier;
  /** The vault's own remaining fraction, 1 when the entry declares no ceiling. */
  vaultHeadroom: number;
};

/** How much of a known window is left, 1 when the window is unknown or unused. */
export function windowHeadroom(used: number, limit: number | null): number | null {
  if (limit === null || !Number.isFinite(limit) || limit <= 0) return null;
  const left = (limit - used) / limit;
  return left < 0 ? 0 : left > 1 ? 1 : left;
}

/** The vault's remaining fraction for one candidate. */
export function vaultHeadroom(candidate: Pick<ServiceCandidate, "usesCount" | "maxUses">): number {
  if (!candidate.maxUses || candidate.maxUses <= 0) return 1;
  const left = (candidate.maxUses - candidate.usesCount) / candidate.maxUses;
  return left < 0 ? 0 : left > 1 ? 1 : left;
}

/**
 * The headroom of one key: the tightest known window, and never better than the vault allows.
 * Unknown windows are left out - a provider that publishes nothing does not get to look empty.
 */
export function headroomOf(
  candidate: ServiceCandidate,
  options: { ledger: UsageLedger; at: number },
): { headroom: number; tier: CostTier } {
  const limit = limitsFor(candidate.service);
  const ledgerKey = candidate.slotKey;
  const windows: Array<{ window: LedgerWindow; limit: number | null }> = [
    { window: "minute", limit: limit.rpm },
    { window: "hour", limit: limit.rph },
    { window: "day", limit: limit.rpd },
  ];
  const known: number[] = [];
  for (const { window, limit: ceiling } of windows) {
    const value = windowHeadroom(options.ledger.count(ledgerKey, window, options.at), ceiling);
    if (value !== null) known.push(value);
  }
  if (limit.concurrency !== null && limit.concurrency > 0) {
    // Parallel jobs are the minute's traffic for a job-shaped provider: the count of jobs started in
    // the last minute against the concurrency ceiling is the closest honest reading of it.
    const value = windowHeadroom(options.ledger.count(ledgerKey, "minute", options.at), limit.concurrency);
    if (value !== null) known.push(value);
  }
  const vault = vaultHeadroom(candidate);
  const headroom = known.length === 0 ? vault : Math.min(vault, ...known);
  return { headroom, tier: limit.cost };
}

/**
 * Metered capacity is the one hard boundary: nothing metered is chosen while a key that is free or
 * already paid for still has room. Between those two, headroom decides, because a free key one
 * request from its ceiling is a worse choice than a paid key that is idle - the free tier is not
 * worth a 429. Free only wins a tie.
 */
const METERED = 1;
const tierBoundary = (tier: CostTier): number => (tier === "metered" ? METERED : 0);
const tierTiebreak = (tier: CostTier): number => (tier === "free" ? 0 : 1);

/**
 * The candidates, best first.
 *
 * Ordering is cost tier, then headroom, then the least recently used, then the slot name so the
 * answer is stable when everything else ties. `exclude` is how a caller that already failed with one
 * key asks for the next best without re-picking the same one.
 */
export function rankCandidates(
  candidates: readonly ServiceCandidate[],
  options: { ledger: UsageLedger; at: number; exclude?: readonly string[] },
): RankedCandidate[] {
  const excluded = new Set(options.exclude ?? []);
  return candidates
    .filter((candidate) => !excluded.has(candidate.slotKey))
    .map((candidate) => {
      const { headroom, tier } = headroomOf(candidate, options);
      return { ...candidate, headroom, tier, vaultHeadroom: vaultHeadroom(candidate) };
    })
    .sort((left, right) => {
      if (tierBoundary(left.tier) !== tierBoundary(right.tier)) return tierBoundary(left.tier) - tierBoundary(right.tier);
      if (right.headroom !== left.headroom) return right.headroom - left.headroom;
      if (tierTiebreak(left.tier) !== tierTiebreak(right.tier)) return tierTiebreak(left.tier) - tierTiebreak(right.tier);
      const leftUsed = left.lastUsedAt ? Date.parse(left.lastUsedAt) : 0;
      const rightUsed = right.lastUsedAt ? Date.parse(right.lastUsedAt) : 0;
      if (leftUsed !== rightUsed) return leftUsed - rightUsed;
      return left.slotKey.localeCompare(right.slotKey);
    });
}

export type DistributorOptions = {
  ledger: UsageLedger;
  at?: number;
  /** The environment fallback a family declares, read only when every vault key is spent. */
  env?: { get: (key: string) => string | undefined };
};

export type Distributor = {
  /** The best key right now, or null when this person has none for the family. */
  pick(chain: ServiceKeyChain, options?: { exclude?: readonly string[]; at?: number }): Promise<ResolvedServiceKey | null>;
  /** The best `count` distinct keys, for calls that run in parallel. */
  pickMany(chain: ServiceKeyChain, count: number, options?: { exclude?: readonly string[]; at?: number }): Promise<ResolvedServiceKey[]>;
  /** The ordering the distributor would use, without spending anything. */
  order(chain: ServiceKeyChain, options?: { exclude?: readonly string[]; at?: number }): Promise<RankedCandidate[]>;
};

/**
 * A distributor over one ledger.
 *
 * `pick` resolves and spends one key; `pickMany` spends up to `count` different keys so a batch of
 * parallel jobs does not land on one key; `order` is for a caller that wants to see the decision.
 */
export function createDistributor(options: DistributorOptions): Distributor {
  const at = () => options.at ?? Date.now();

  const order = async (
    chain: ServiceKeyChain,
    overrides: { exclude?: readonly string[]; at?: number } = {},
  ): Promise<RankedCandidate[]> => {
    const candidates = await chain.candidates();
    return rankCandidates(candidates, { ledger: options.ledger, at: overrides.at ?? at(), exclude: overrides.exclude });
  };

  return {
    order,
    async pick(chain, overrides = {}) {
      const ranked = await order(chain, overrides);
      for (const candidate of ranked) {
        if (candidate.headroom <= 0) continue;
        const resolved = await chain.spend(candidate);
        if (resolved) {
          options.ledger.record(candidate.slotKey, overrides.at ?? at());
          return resolved;
        }
      }
      // Every key this person has is spent or refused: the family's own environment fallback is the
      // last resort, exactly as it was before there was a distributor.
      const env = options.env ?? Deno.env;
      for (const name of chain.slot.env) {
        const value = env.get(name);
        if (value && value.trim()) return { key: value.trim(), source: "env", service: chain.slot.slotKey };
      }
      return null;
    },
    async pickMany(chain, count, overrides = {}) {
      const ranked = await order(chain, overrides);
      const picked: ResolvedServiceKey[] = [];
      for (const candidate of ranked) {
        if (picked.length >= count) break;
        if (candidate.headroom <= 0) continue;
        const resolved = await chain.spend(candidate);
        if (resolved) {
          options.ledger.record(candidate.slotKey, overrides.at ?? at());
          picked.push(resolved);
        }
      }
      return picked;
    },
  };
}

/**
 * Run one job with the best key, and with the next best if it fails.
 *
 * This is the shape every caller wants: give me a key, use it, and if the provider refuses it try
 * the next key rather than the next request. `exclude` grows as keys are tried, so the distributor
 * never hands back the same key twice in one job.
 */
export async function withDistributedKey<T>(input: {
  chain: ServiceKeyChain;
  distributor: Distributor;
  run: (resolved: ResolvedServiceKey) => Promise<T>;
  /** Errors that no other key can fix (a file that is too large), re-thrown as they are. */
  fatal?: (error: unknown) => boolean;
}): Promise<T> {
  const tried: string[] = [];
  let lastError: unknown = null;
  let envTried = false;
  // A bounded loop: every key is tried once, the environment at most once, and the count is a guard
  // against a chain that keeps answering with something the distributor has already excluded.
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const resolved = await input.distributor.pick(input.chain, { exclude: tried });
    if (!resolved) break;
    if (resolved.slotKey) tried.push(resolved.slotKey);
    else if (resolved.source === "env") {
      if (envTried) break;
      envTried = true;
    }
    try {
      return await input.run(resolved);
    } catch (error) {
      if (input.fatal?.(error)) throw error;
      lastError = error;
    }
  }
  throw lastError ?? new Error("no_key_available");
}

/** One distributor for the isolate, with one ledger behind it. */
const isolateLedger = createUsageLedger();
export const isolateDistributor = createDistributor({ ledger: isolateLedger });

export type { ServiceKeyChain, ServiceSlot, ServiceCandidate, ResolvedServiceKey };
