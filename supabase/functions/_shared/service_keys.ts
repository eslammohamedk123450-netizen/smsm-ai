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

/**
 * Slot keys as the vault stores them, one per service family.
 *
 * The vault does not store one naming scheme. Adopted slots in the wild are the bare service name
 * (`tavily`) granted the action `read`, while a slot created from the app's own request carries the
 * env-style name (`tavily_api_key`) granted `search.web`. Both are real rows, so a resolver that
 * knows only one of them silently never finds the other. Each family therefore lists its attempts in
 * order, bare name first because that is what adoption produces, and the first row the vault returns
 * wins. `slotKey`/`actionKey` stay as the family's primary name for callers that read it.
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
    env: ["AGNES_API_KEY"],
  },
  speechOut: {
    slotKey: "speechify",
    actionKey: "read",
    attempts: [
      { slotKey: "speechify", actionKey: "read" },
      { slotKey: "speechify_api_key", actionKey: "read" },
    ],
    env: ["SPEECHIFY_API_KEY"],
  },
  speechIn: {
    slotKey: "groq",
    actionKey: "read",
    attempts: [
      { slotKey: "groq", actionKey: "read" },
      { slotKey: "groq_api_key", actionKey: "read" },
    ],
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
    env: [],
  },
} as const;

export type ServiceSlot = {
  slotKey: string;
  actionKey: string;
  attempts?: readonly { slotKey: string; actionKey: string }[];
  env: readonly string[];
};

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
    const attempts = slot.attempts ?? [{ slotKey: slot.slotKey, actionKey: slot.actionKey }];
    for (const attempt of attempts) {
      try {
        const key = await useUserSecret(client as never, userId, attempt.slotKey, attempt.actionKey);
        if (key) return { key, source: "vault" };
      } catch {
        // No row under this name, no grant, or the use ceiling is spent: try the next name, then
        // fall through to the environment.
      }
    }
  }
  for (const name of slot.env) {
    const value = env.get(name);
    if (value && value.trim()) return { key: value.trim(), source: "env" };
  }
  return null;
}
