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
      // Live turn, 16 Dec: «ابعتلي آخر إيميل من بنكي» answered «Gmail مش مربوط بالحساب» with no state
      // read behind it. Unknown is not disconnected, and the sentence for unknown is about looking,
      // not about the person's account.
      "ولو حد سأل عن إيميل أو درايف أو تقويم والحالة مش مقروءة، قولي إنك محتاجة تشوفي الحساب الأول، ومتقوليش إن التطبيق مش مربوط.",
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
    // v478, 16 Dec: this line said «ولو محتاج تطبيق مش موصول ابعتله لينك الربط» and the model wrote
    // the promise with no link, because no link existed in the turn. A link is written only when one
    // is in the row; otherwise the sentence is the honest one.
    "«مش معروف» مش معناها «مش موصول»: جرّب الأداة الأول. ولو تطبيق مش موصول وفيه لينك ربط جاهز في السطور فوق، ابعته زي ما هو. ولو مفيش لينك، قولي إنك مش قادرة تربطه دلوقتي، ومتكتبيش «الرابط التالي» ولا أي لينك من عندك.",
  ].join("\n");
}


/**
 * Which service the ask named, if it named one.
 *
 * 16 Dec, v473: «اربطلي جوجل درايف» was answered with «Gmail مش موصولة بحسابك دلوقتي، فمش قادرة أفتح
 * حساب جيميلك وأوصلك جوجل درايف» - the wrong service first, and two services joined in one sentence.
 * The block above lists every app, so the model read the first line and answered about it. The
 * decision here is which app the sentence is about, and it is made from the person's own words.
 */
const SERVICE_ALIASES: Array<{ key: ComposioToolkitKey; label: string; pattern: RegExp }> = [
  { key: "gmail", label: "Gmail", pattern: /(?:gmail|جيميل|جي\s?ميل|البريد|الإيميل|الايميل|ايميل|إيميل)/iu },
  // «تقويم» is a schedule as often as it is the app, and «المواعيد» was dropped for the same reason:
  // «فين مواعيد القطر» is not a calendar question. The word stays because «اربطلي التقويم» is a real
  // ask, and the line below tells the model to disregard it when the message is not about the app.
  { key: "googlecalendar", label: "Google Calendar", pattern: /(?:calendar|كالندر|التقويم|تقويم)/iu },
  // Bare Latin «drive» is a verb - «I drive to work» - so the Latin form needs its brand in front of
  // it. The Arabic «درايف» is the app and nothing else.
  { key: "googledrive", label: "Google Drive", pattern: /(?:google\s*drive|درايف|دريف)/iu },
  { key: "github", label: "GitHub", pattern: /(?:github|جيت\s?هاب|جيت\s?هَب)/iu },
];

/**
 * Whether the message is doing something with an app, or only talking about email as content.
 *
 * «اكتبلي إيميل لمديري» mentions mail and is not a mail-connection question; «اربطلي جوجل درايف» is.
 * The line below exists to stop the wrong app being answered about, not to announce an app for every
 * message that mentions one, so it fires on the ask and stays quiet on the mention. A message with no
 * such cue gets no line at all, which is the honest answer when the two cannot be told apart.
 */
export const APP_ASK =
  /(?:اربط|أربط|ربط|ربطي|وصل|وصلي|موصل|اتصل|افتح|افتحي|شوف|شوفي|هات|هاتي|جيب|نزّل|نزل|رفع|ارفع|حط|حطي|اقرا|اقرأ|بص|بصي|زامن|زامني|\b(?:sync|connect|open|check)\b)/iu;

/** True when the message is doing something with an app rather than only mentioning one. */
export function appAskIn(message: string): boolean {
  return APP_ASK.test(String(message ?? ""));
}

/** The services named in a message, in the order the block lists them. */
export function servicesNamedIn(message: string): Array<{ key: ComposioToolkitKey; label: string }> {
  const text = String(message ?? "");
  if (!text.trim()) return [];
  return SERVICE_ALIASES.filter(({ pattern }) => pattern.test(text)).map(({ key, label }) => ({ key, label }));
}

/**
 * The sentence that makes the named service the subject.
 *
 * It adds a subject and forbids nothing that was not named. The first version forbade naming another
 * app at all, and the review measured what that costs: «وصلني إيميل فيه ملف، حطه على نوشن» named
 * Notion, which is outside the four, and the line told her not to name it. A focus line may never
 * suppress a service the person named, so the only thing it narrows is where the connect link goes.
 */
export function connectionFocusLine(message: string): string {
  const text = String(message ?? "");
  const named = servicesNamedIn(text);
  if (named.length === 0 || !appAskIn(text)) return "";
  if (named.length === 1) {
    return `الطلب ده فيه ${named[0].label}. لو محتاج ربط، ابدأي بيه: الكلام عنه هو، ولينك الربط بتاعه هو. `
      + `وأي تطبيق تاني هو ذكره في رسالته ليه موضوعه برضه، فمتلغيهوش. `
      + `ولو الكلام مش عن التطبيق ده فعلاً، تجاهليه في الموضوع، ومتبعتيش أكتر من لينك ربط واحد.`;
  }
  return `الطلب ده فيه ${named.map((entry) => entry.label).join(" و ")}: دول موضوع الرد. `
    + `وأي تطبيق تاني هو ذكره ليه موضوعه برضه، فمتلغيهوش، ومتبعتيش أكتر من لينك ربط واحد.`;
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
  /** The person's own words for this turn: the app they named is the subject of the answer. */
  message?: string;
  /** The live read, injected so a test never touches the provider. */
  readState: () => Promise<ConnectionState>;
  now?: () => number;
  ttlMs?: number;
}

/** The block for this account, from cache when it is fresh, from the provider when it is not. */
export interface ConnectionSnapshot {
  /** The block, with this message's focus line when the message asks for an app. */
  block: string;
  /** The state the block was built from - the live read, or the cached one when it is still fresh. */
  state: ConnectionState | null;
}

/**
 * The block and the state it came from, together.
 *
 * They are returned as one value because the caller mints a connect link from the same state: reading
 * `lastConnectionState` separately is a second read of a cache that may be older than the block, and
 * a link minted for an app the person has since connected is a wrong link. One read, one answer.
 */
export async function connectionSnapshotFor(options: ConnectionContextOptions): Promise<ConnectionSnapshot> {
  const now = options.now ?? (() => Date.now());
  const ttl = options.ttlMs ?? CONNECTION_TTL_MS;
  // The focus line is per message, so it is added after the cached block rather than inside it: two
  // turns a minute apart name two different apps, and the state is the part worth caching.
  const focus = connectionFocusLine(options.message ?? "");
  const withFocus = (block: string): string => (focus ? `${block}\n${focus}` : block);
  const cached = cache.get(options.userId);
  if (cached && now() - cached.at < ttl) return { block: withFocus(cached.block), state: cached.state };

  let block: string;
  let state: ConnectionState | null = null;
  try {
    state = await options.readState();
    block = connectionBlock(state);
  } catch {
    // Not cached: a failed read must be retried on the next turn rather than remembered.
    return { block: withFocus(connectionBlock(null)), state: null };
  }
  cache.set(options.userId, { at: now(), block, state });
  return { block: withFocus(block), state };
}

export async function connectionContextFor(options: ConnectionContextOptions): Promise<string> {
  return (await connectionSnapshotFor(options)).block;
}
