// Where a service key comes from, in one place.
//
// The vault is the source of truth: a person's own key, with the action it may be used for and a
// use ceiling, is what the tools should spend. The function's environment stays as a fallback so
// nothing that works today stops working while keys are being adopted into the vault.
//
// The value never leaves this module's caller: it goes straight into the outbound request, is
// never logged, never returned from a tool and never put in a prompt.
import { listUserVaultEntries, useUserSecret, type VaultClient, type VaultEntry } from "./user_vault.ts";

export type ServiceKeySource = "vault" | "env";

/**
 * `service` is which member of the family answered - "deepgram" rather than "speechIn" - because a
 * family with several providers needs a different request shape per key, and the caller is the only
 * one that can tell. It is internal: nothing a person reads ever carries it.
 */
export type ResolvedServiceKey = {
  key: string;
  source: ServiceKeySource;
  service?: string;
  /** The vault slot it came from, so a caller can exclude it when it fails. Null for an env key. */
  slotKey?: string;
};

/**
 * Slot keys as the vault stores them, one per service family.
 *
 * The vault does not store one naming scheme. Adopted slots in the wild are the bare service name
 * (`tavily`) granted the action `read`, while a slot created from the app's own request carries the
 * env-style name (`tavily_api_key`) granted `search.web`. Both are real rows, so a resolver that
 * knows only one of them silently never finds the other. Each family therefore lists its attempts in
 * order, bare name first because that is what adoption produces, and the first row the vault returns
 * wins. `slotKey`/`actionKey` stay as the family's primary name for callers that read it.
 *
 * `aliases` is the same fact for the *other* keys of the family: adoption names a second key of the
 * same service `speechify-solina-2`, and one person can hold eleven of them. Those never match a
 * fixed attempt list, so a family that declares aliases also walks every adopted slot whose name
 * starts with one of them - see `serviceKeyChain`. Without that walk, 49 adopted keys would resolve
 * to the one key whose name happens to be exact and the rest would sit unused.
 */
export const SERVICE_SLOTS = {
  search: {
    slotKey: "tavily",
    actionKey: "read",
    attempts: [
      { slotKey: "tavily", actionKey: "read" },
      { slotKey: "tavily_api_key", actionKey: "search.web" },
      { slotKey: "tavily_api_key", actionKey: "read" },
    ],
    aliases: ["tavily", "exa"],
    env: ["TAVILY_API_KEY"],
  },
  crawl: {
    slotKey: "firecrawl",
    actionKey: "read",
    attempts: [
      { slotKey: "firecrawl", actionKey: "read" },
      { slotKey: "firecrawl_api_key", actionKey: "search.web" },
      { slotKey: "firecrawl_api_key", actionKey: "read" },
    ],
    aliases: ["firecrawl"],
    env: ["FIRECRAWL_API_KEY"],
  },
  // The media four. Listed here as well as read by media_generation.ts, because the skills catalog
  // decides whether a row is available from this table: a slot that exists only in the media module
  // would resolve a key fine in the chat and still be greyed out on the screen, which is the one
  // contradiction the catalog exists to prevent.
  image: {
    slotKey: "agnes",
    actionKey: "read",
    attempts: [
      { slotKey: "agnes", actionKey: "read" },
      { slotKey: "agnes_api_key", actionKey: "read" },
    ],
    aliases: ["agnes"],
    env: ["AGNES_API_KEY"],
  },
  speechOut: {
    slotKey: "speechify",
    actionKey: "read",
    attempts: [
      { slotKey: "speechify", actionKey: "read" },
      { slotKey: "speechify_api_key", actionKey: "read" },
    ],
    aliases: ["speechify"],
    env: ["SPEECHIFY_API_KEY"],
  },
  // Speech in is the one family with more than one provider behind it: Whisper on Groq is the first
  // choice for Arabic and Egyptian dialect, and Deepgram and AssemblyAI are the same job on a
  // different account. The order here is the order they are tried; a provider the caller cannot
  // speak to is filtered out before its key is spent (see `accept` on `serviceKeyChain`).
  speechIn: {
    slotKey: "groq",
    actionKey: "read",
    attempts: [
      { slotKey: "groq", actionKey: "read" },
      { slotKey: "groq_api_key", actionKey: "read" },
    ],
    aliases: ["groq", "deepgram", "assemblyai", "gladia"],
    env: ["GROQ_API_KEY"],
  },
  // The model gateway. One key for one gateway, spent on every model call, so it is not a provider
  // key: nothing swaps it when a call fails and no health probe marks it. The environment is
  // deliberately empty. The other families keep an env fallback so nothing that worked before
  // adoption stops working, but a gateway key that arrives by env would be a second way in, and the
  // person's vault is meant to be the only one.
  models: {
    slotKey: "model-gateway",
    actionKey: "read",
    attempts: [{ slotKey: "model-gateway", actionKey: "read" }],
    aliases: ["model-gateway"],
    // One key for one gateway. There are no siblings to fall back to, so the family is not listed:
    // a turn without a gateway key must not pay for a vault listing on its way to "no key".
    single: true,
    env: [],
  },
  // A chat provider whose key the person keeps in their vault instead of the rotation registry.
  // Each of these is only consulted when the registry has no live key for that provider, so the
  // platform's own keys keep serving and the person's key is the fallback, not the default.
  modelsOpenrouter: {
    slotKey: "openrouter",
    actionKey: "read",
    attempts: [{ slotKey: "openrouter", actionKey: "read" }],
    aliases: ["openrouter"],
    env: [],
  },
  modelsGemini: {
    slotKey: "gemini",
    actionKey: "read",
    attempts: [{ slotKey: "gemini", actionKey: "read" }],
    aliases: ["gemini"],
    env: [],
  },
  // Outbound mail from Solina's own address. A sending domain has to be verified before Resend
  // will deliver to anyone, so this family is resolved by the mail module and not by a chat tool:
  // with no key, or an unverified domain, the caller says so instead of pretending it sent.
  mail: {
    slotKey: "resend",
    actionKey: "read",
    attempts: [{ slotKey: "resend", actionKey: "read" }],
    aliases: ["resend"],
    env: ["RESEND_API_KEY"],
  },
  // The error tracker. Its key is not a bearer token and no tool spends it: the reporter parses it
  // as a DSN and posts an envelope, and a value that is not a DSN reports nothing.
  errors: {
    slotKey: "sentry",
    actionKey: "read",
    attempts: [{ slotKey: "sentry", actionKey: "read" }],
    aliases: ["sentry"],
    env: ["SENTRY_DSN"],
  },
  modelsGroq: {
    slotKey: "groq",
    actionKey: "read",
    attempts: [{ slotKey: "groq", actionKey: "read" }],
    aliases: ["groq"],
    env: [],
  },
} as const;

export type ServiceSlot = {
  slotKey: string;
  actionKey: string;
  attempts?: readonly { slotKey: string; actionKey: string }[];
  /** Service names whose adopted slots may also answer for this family (`speechify`, `exa`, ...). */
  aliases?: readonly string[];
  /** One key for one service, with no adopted siblings: the family is never listed. */
  single?: boolean;
  env: readonly string[];
};

const SLOT_SEPARATORS = ["-", "_", "."];

/** Whether an adopted slot belongs to a service: the bare name, or the name with a suffix. */
export function slotMatchesAlias(slotKey: string, alias: string): boolean {
  const key = slotKey.trim().toLowerCase();
  const name = alias.trim().toLowerCase();
  if (!key || !name) return false;
  if (key === name) return true;
  return SLOT_SEPARATORS.some((separator) => key.startsWith(`${name}${separator}`));
}

/**
 * The service part of an entry's label: "speechify — name@example.com" is `speechify`.
 *
 * A person names the slot and the vault writes the label; adoption may pick a slot key that carries
 * no service name at all (`key-12`) and still label the row honestly. The label is therefore a second
 * signal, and a family that declares aliases matches either one.
 */
export function serviceFromLabel(label: string): string {
  return String(label ?? "").split(/\s+[—–-]\s+/u)[0].trim().toLowerCase();
}

/** The service a slot belongs to, as the family names it. Unknown names answer with the slot key. */
export function serviceForSlot(slotKey: string, slot: ServiceSlot, label?: string): string {
  for (const alias of slot.aliases ?? []) {
    if (slotMatchesAlias(slotKey, alias)) return alias;
  }
  const named = serviceFromLabel(label ?? "");
  for (const alias of slot.aliases ?? []) {
    if (named === alias) return alias;
  }
  return slot.slotKey;
}

/**
 * The action to spend an adopted slot for.
 *
 * The entry's own declaration wins: adoption wrote the actions the person allowed, and asking for
 * anything else would be refused. `read` is the action adoption writes for a bare service key; the
 * family's own action is preferred when the entry declares it.
 */
export function actionForEntry(entry: Pick<VaultEntry, "allowedActions">, slot: ServiceSlot): string {
  const declared = entry.allowedActions ?? [];
  const candidates = [slot.actionKey, "read", ...(slot.attempts ?? []).map((attempt) => attempt.actionKey)];
  for (const candidate of candidates) {
    if (declared.includes(candidate)) return candidate;
  }
  return declared[0] ?? slot.actionKey;
}

/** One key the person could spend for a family, with what the vault knows about its ceiling. */
export type ServiceCandidate = {
  slotKey: string;
  actionKey: string;
  /** Which member of the family this key belongs to: `speechify`, `deepgram`, `tavily`. */
  service: string;
  /** Uses already spent, and the ceiling the entry declares. 0 means the entry declares none. */
  usesCount: number;
  maxUses: number;
  lastUsedAt: string | null;
};

export type ServiceKeyChain = {
  readonly slot: ServiceSlot;
  /**
   * Every key this person could spend for the family, without spending any: the fixed names plus the
   * adopted siblings, filtered by `accept`. This is what the distributor ranks.
   */
  candidates(): Promise<ServiceCandidate[]>;
  /** Spend one named candidate. Null when it is refused, missing, or already spent by this chain. */
  spend(candidate: ServiceCandidate): Promise<ResolvedServiceKey | null>;
  /**
   * The next key to spend, resolved only when it is asked for. A key's ceiling is spent on a real
   * attempt, never on the list of candidates: eleven adopted keys are one `next()` per failure, not
   * eleven up front.
   */
  next(): Promise<ResolvedServiceKey | null>;
};

export type ServiceKeyChainOptions = {
  env?: { get: (key: string) => string | undefined };
  /** Skip a candidate before its key is spent - a provider this caller has no adapter for. */
  accept?: (service: string, slotKey: string) => boolean;
};

type Candidate = { slotKey: string; actionKey: string; service: string };

/**
 * Every key this person has for one family, in the order they should be spent.
 *
 * The order is the family's own attempts first (that is what keeps today's behaviour and today's
 * tests), then every other adopted slot for the service, least-used first so a family with many keys
 * spreads the load instead of burning one to its ceiling, then the environment.
 */
export async function serviceKeyChain(
  client: unknown,
  userId: string,
  slot: ServiceSlot,
  options: ServiceKeyChainOptions = {},
): Promise<ServiceKeyChain> {
  const env = options.env ?? Deno.env;
  const attempts = slot.attempts ?? [{ slotKey: slot.slotKey, actionKey: slot.actionKey }];
  const queue: Candidate[] = attempts.map((attempt) => ({
    slotKey: attempt.slotKey,
    actionKey: attempt.actionKey,
    service: serviceForSlot(attempt.slotKey, slot),
  }));
  const spent = new Set<string>();
  let cursor = 0;
  let discovered = false;
  let envRead = false;
  let listing: Promise<VaultEntry[]> | null = null;

  /** The vault's own list, read at most once per chain and never fatal. */
  const entries = (): Promise<VaultEntry[]> => {
    if (!client || !userId) return Promise.resolve([]);
    if (!listing) listing = listUserVaultEntries(client as VaultClient, userId).catch(() => []);
    return listing;
  };

  const usable = (candidate: Candidate): boolean =>
    options.accept ? options.accept(candidate.service, candidate.slotKey) : true;

  const discover = async (): Promise<ServiceCandidate[]> => {
    try {
      const rows = await entries();
      const aliases = slot.aliases ?? [slot.slotKey];
      const belongs = (entry: { slotKey: string; label: string }): boolean =>
        aliases.some((alias) => slotMatchesAlias(entry.slotKey, alias)) ||
        aliases.some((alias) => serviceFromLabel(entry.label) === alias);
      return rows
        .filter((entry) => entry.hasValue)
        .filter(belongs)
        .map((entry) => ({
          slotKey: entry.slotKey,
          actionKey: actionForEntry(entry, slot),
          service: serviceForSlot(entry.slotKey, slot, entry.label),
          usesCount: entry.usesCount,
          maxUses: entry.maxUses,
          lastUsedAt: entry.lastUsedAt,
          // Least used first: eleven keys of one service should take turns.
          pressure: entry.maxUses > 0 ? entry.usesCount / entry.maxUses : entry.usesCount,
        }))
        .sort((left, right) => left.pressure - right.pressure)
        .map(({ slotKey, actionKey, service, usesCount, maxUses, lastUsedAt }) => ({ slotKey, actionKey, service, usesCount, maxUses, lastUsedAt }));
    } catch {
      // No listing (old schema, no permission): the attempts above are still worth trying.
      return [];
    }
  };

  const spendCandidate = async (candidate: { slotKey: string; actionKey: string; service?: string }): Promise<ResolvedServiceKey | null> => {
    if (!client || !userId) return null;
    const id = `${candidate.slotKey}:${candidate.actionKey}`;
    if (spent.has(id)) return null;
    spent.add(id);
    try {
      const key = await useUserSecret(client as never, userId, candidate.slotKey, candidate.actionKey);
      if (!key) return null;
      return { key, source: "vault", service: candidate.service ?? serviceForSlot(candidate.slotKey, slot), slotKey: candidate.slotKey };
    } catch {
      return null;
    }
  };

  return {
    slot,
    async candidates(): Promise<ServiceCandidate[]> {
      const fixed: ServiceCandidate[] = attempts.map((attempt) => ({
        slotKey: attempt.slotKey,
        actionKey: attempt.actionKey,
        service: serviceForSlot(attempt.slotKey, slot),
        usesCount: 0,
        maxUses: 0,
        lastUsedAt: null,
      }));
      const found = slot.single === true ? [] : await discover();
      const seen = new Set<string>();
      const out: ServiceCandidate[] = [];
      for (const candidate of [...fixed, ...found]) {
        const id = `${candidate.slotKey}:${candidate.actionKey}`;
        if (seen.has(id)) continue;
        seen.add(id);
        if (!usable(candidate)) continue;
        out.push(candidate);
      }
      return out;
    },
    spend: spendCandidate,
    async next(): Promise<ResolvedServiceKey | null> {
      for (;;) {
        if (cursor < queue.length) {
          const candidate = queue[cursor++];
          const id = `${candidate.slotKey}:${candidate.actionKey}`;
          if (spent.has(id) || !usable(candidate)) continue;
          spent.add(id);
          if (!client || !userId) continue;
          try {
            const key = await useUserSecret(client as never, userId, candidate.slotKey, candidate.actionKey);
            if (key) return { key, source: "vault", service: candidate.service, slotKey: candidate.slotKey };
          } catch {
            // No row under this name, no grant, or the use ceiling is spent: next candidate.
          }
          continue;
        }
        if (!discovered) {
          discovered = true;
          if (slot.single !== true) queue.push(...await discover());
          continue;
        }
        if (!envRead) {
          envRead = true;
          for (const name of slot.env) {
            const value = env.get(name);
            if (value && value.trim()) {
              return { key: value.trim(), source: "env", service: slot.slotKey };
            }
          }
        }
        return null;
      }
    },
  };
}

/**
 * Resolve one service key for this user: the vault first, the environment second.
 *
 * A vault refusal is not an error to paper over: it means the person has not granted this action,
 * so it falls through to the environment, and if that is empty the caller gets null and must say
 * plainly that the service is not available rather than inventing a result.
 */
export async function resolveServiceKey(
  client: unknown,
  userId: string,
  slot: ServiceSlot,
  env: { get: (key: string) => string | undefined } = Deno.env,
): Promise<ResolvedServiceKey | null> {
  const chain = await serviceKeyChain(client, userId, slot, { env });
  return await chain.next();
}
