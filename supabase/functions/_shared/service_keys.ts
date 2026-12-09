// Where a service key comes from, in one place.
//
// The vault is the source of truth: a person's own key, with the action it may be used for and a
// use ceiling, is what the tools should spend. The function's environment stays as a fallback so
// nothing that works today stops working while keys are being adopted into the vault.
//
// The value never leaves this module's caller: it goes straight into the outbound request, is
// never logged, never returned from a tool and never put in a prompt.
import { useUserSecret } from "./user_vault.ts";

export type ServiceKeySource = "vault" | "env";

export type ResolvedServiceKey = { key: string; source: ServiceKeySource };

/** Slot keys as the vault stores them, one per service family. */
export const SERVICE_SLOTS = {
  search: { slotKey: "tavily_api_key", actionKey: "search.web", env: ["TAVILY_API_KEY"] },
  crawl: { slotKey: "firecrawl_api_key", actionKey: "search.web", env: ["FIRECRAWL_API_KEY"] },
} as const;

export type ServiceSlot = { slotKey: string; actionKey: string; env: readonly string[] };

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
  if (client && userId) {
    try {
      const key = await useUserSecret(client as never, userId, slot.slotKey, slot.actionKey);
      if (key) return { key, source: "vault" };
    } catch {
      // No vault entry, no grant, or the use ceiling is spent: fall through to the environment.
    }
  }
  for (const name of slot.env) {
    const value = env.get(name);
    if (value && value.trim()) return { key: value.trim(), source: "env" };
  }
  return null;
}
