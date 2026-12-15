// What apps this account has connected, in the turn's context, so the model never has to guess.
//
// The failure this exists to stop: the person connected Gmail, asked about his mail, and the bot
// answered «مش ظاهر عندي اتصال فعّال بالبريد في المحادثة دي». The provider had an active account
// at that moment and twenty-two gmail skills were registered; the turn simply never called one
// and wrote a sentence instead. A fact we hold must be in front of the model, not one tool call
// away from it.
//
// Two rules, and they are the reason this is a module rather than three lines in the prompt:
//   * a failed read says "unknown", never "not connected". A read that breaks must not become a
//     false claim about the person's own account.
//   * one provider call per account per minute, not one per message: the state changes when the
//     person connects something, and a minute-old answer is still true for every purpose a
//     conversation has.
import type { ComposioToolkitKey } from "../_shared/composio.ts";

export const CONNECTION_TTL_MS = 60_000;

export type ConnectionState = Partial<Record<ComposioToolkitKey, { connected: boolean }>>;

/** The names the person sees in the app, in the order they matter to a conversation. */
const LABELS: Array<{ key: ComposioToolkitKey; label: string }> = [
  { key: "gmail", label: "Gmail" },
  { key: "googlecalendar", label: "Google Calendar" },
  { key: "googledrive", label: "Google Drive" },
  { key: "github", label: "GitHub" },
];

const cache = new Map<string, { at: number; block: string; state: ConnectionState | null }>();

/** Test seam: forget every cached answer. */
export function clearConnectionCache(): void {
  cache.clear();
}

/**
 * The line itself. `state` null means the read failed: the block then says the state is unknown,
 * because "we could not check" and "nothing is connected" are different sentences and only one of
 * them is true.
 */
export function connectionBlock(state: ConnectionState | null): string {
  const header = "حالة التطبيقات المربوطة بحساب المستخدم دلوقتي (من الحساب نفسه، استخدمها بدل التخمين):";
  if (!state) {
    // An unread state is not an empty one. On 15 Dec two free_race turns answered with account state
    // nobody had read - «جوجلكالندر مش موصول» for a connected calendar, «سبوتيفاي مش موصول» for a
    // service with no read at all - and offered a connect link. A false "not connected" sends him to
    // fix something that is not broken, so when the read did not happen the turn may say neither.
    return [
      header,
      "مش قادر أتأكد من حالة التطبيقات دلوقتي: جرّب أداة التطبيق الأول، ومتقولش إن مفيش اتصال ولا إن فيه اتصال من غير نتيجة أداة، ومتبعتش لينك ربط إلا لو الحالة اتقريت وقالت إن التطبيق مش متصل.",
    ].join("\n");
  }
  const parts = LABELS.map(({ key, label }) => {
    const entry = state[key];
    if (!entry) return `${label}: مش معروف`;
    return `${label}: ${entry.connected ? "موصول ✓" : "مش موصول ✗"}`;
  });
  // One rule, not two paragraphs: «مش معروف» is not «مش موصول», and a request that needs an app that
  // is not connected gets the link instead of a claim about his account. Measured at 384 characters
  // with two long rules; this is the same instruction in one line.
  return [
    header,
    parts.join(" · "),
    "«مش معروف» مش معناها «مش موصول»: جرّب الأداة الأول، ولو محتاج تطبيق مش موصول ابعتله لينك الربط.",
  ].join("\n");
}


export function connectionCapabilities(state: ConnectionState | null): string[] {
  if (!state) return [];
  return LABELS.filter(({ key }) => state[key]?.connected === true).map(({ label }) => label);
}

export function lastConnectionState(userId: string): ConnectionState | null {
  return cache.get(userId)?.state ?? null;
}

export interface ConnectionContextOptions {
  userId: string;
  /** The live read, injected so a test never touches the provider. */
  readState: () => Promise<ConnectionState>;
  now?: () => number;
  ttlMs?: number;
}

/** The block for this account, from cache when it is fresh, from the provider when it is not. */
export async function connectionContextFor(options: ConnectionContextOptions): Promise<string> {
  const now = options.now ?? (() => Date.now());
  const ttl = options.ttlMs ?? CONNECTION_TTL_MS;
  const cached = cache.get(options.userId);
  if (cached && now() - cached.at < ttl) return cached.block;

  let block: string;
  let state: ConnectionState | null = null;
  try {
    state = await options.readState();
    block = connectionBlock(state);
  } catch {
    // Not cached: a failed read must be retried on the next turn rather than remembered.
    return connectionBlock(null);
  }
  cache.set(options.userId, { at: now(), block, state });
  return block;
}
