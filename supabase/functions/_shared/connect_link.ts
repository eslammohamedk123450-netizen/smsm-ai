// The one way a turn hands a person a sign-in link for an app that is not linked yet.
//
// A request that needs an app with no account linked should not send him hunting through a screen:
// the reply carries the link itself. The link is the provider's own hosted sign-in page, produced by
// the same connect action the Connected apps screen uses (`createComposioConnectLink`), so nothing
// here authors a URL. It is minted per request for the signed-in user, never stored or reused across
// people, and a failure returns no link at all rather than a placeholder.
import { createComposioConnectLink, type ComposioToolkitKey } from "./composio.ts";
import { isOurUrl, stripForeignLinks } from "./outbound_links.ts";

export const CONNECT_DONE_URL = "https://solina.suly.cloud/connect/done/";

/** A fresh sign-in link for this user and this app, or null when one could not be prepared. */
export async function freshConnectLink(apiKey: string, toolkit: ComposioToolkitKey, userId: string): Promise<string | null> {
  if (!apiKey.trim() || !userId.trim()) return null;
  try {
    const { redirectUrl } = await createComposioConnectLink(apiKey, toolkit, userId, CONNECT_DONE_URL);
    const parsed = new URL(redirectUrl);
    // The provider's link is the only thing that belongs in a reply: https, and nothing else.
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/**
 * What the turn says when the account is not linked: one plain sentence, and the link when there is
 * one. No app name, no provider name, no internal id, because the person reading it only needs to
 * know what happened and what to tap.
 */
export function connectReply(url: string | null): string {
  const head = "الحساب لسه مش مربوط، فمش هقدر أنفذ الطلب ده دلوقتي.";
  // Only our own page is ever handed over. A vendor's sign-in URL is plumbing, and a person who
  // reads it in a chat with a friend is reading our machinery, not a message from her.
  if (url && isOurUrl(url)) {
    return `${head} افتح صفحة الربط دي، وبعد ما تخلص هترجع هنا:\n${url}`;
  }
  return `${head} اربط من صفحة الحساب، وبعدها أنفذ الطلب على طول.`;
}

/**
 * The reply a turn sends when a skill reports an app that is not linked: the skill's own finished
 * sentence when it carries the link, otherwise the plain sentence. It takes only the skill result, so
 * a planner that paraphrases or drops the link cannot change what the person receives.
 */
export function notConnectedTurnReply(
  refused: string | undefined,
  skillText: string,
  ourUrl: string | null = null,
): string | null {
  if (!refused || !/_not_connected$/.test(refused)) return null;
  const text = skillText.trim();
  // A skill's own finished sentence is used only when it carries our link. A sentence with no link
  // at all is not a sentence he should read: it is a skill's own wording, often in English, and the
  // person gets the finished plain sentence instead.
  const urls = text.match(/https?:\/\/\S+/gi) ?? [];
  if (urls.length === 0) return connectReply(ourUrl);
  const kept = stripForeignLinks(text);
  if (!kept || kept !== text) return connectReply(ourUrl);
  return kept;
}

/** The link a person taps: our own page, which exchanges a single-use token for the vendor's sign-in
 *  URL and redirects. The vendor's domain never appears in the message he receives. */
export function siteConnectUrl(toolkit: string, token: string): string {
  return `https://solina.suly.cloud/connect/${encodeURIComponent(toolkit)}?t=${encodeURIComponent(token)}`;
}

/** Mints a single-use token for this user and app and returns the link that carries it, or null. */
export async function freshSiteConnectLink(
  supabase: { rpc: (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }> } | null,
  toolkit: string,
  userId: string,
): Promise<string | null> {
  if (!supabase?.rpc || !userId.trim()) return null;
  try {
    const { data, error } = await supabase.rpc("suly_mint_connect_token", { p_user_id: userId, p_app: toolkit });
    if (error || typeof data !== "string" || !data.trim()) return null;
    return siteConnectUrl(toolkit, data.trim());
  } catch {
    return null;
  }
}

/**
 * A sentence that promises a link, when no link is in the reply.
 *
 * v478, 16 Dec: «اربطلي جوجل درايف» came back «يمكنك ربط حساب Google Drive عبر الرابط التالي:» and
 * then nothing - a promise of an artifact that did not exist, which is worse than saying it cannot be
 * connected right now. The link is minted by `freshSiteConnectLink` and handed over by
 * `connectReply`; a model sentence about a link is only true when a URL follows it. So the sentence
 * goes, and the honest sentence takes its place.
 */
const LINK_PROMISE =
  /(?:الرابط التالي|اللينك التالي|عبر الرابط|عبر اللينك|من خلال الرابط|لينك الربط|رابط الربط|هذا الرابط|هذا اللينك|the link below|following link)/iu;

// No promise about what happens after: a fallback that says it cannot connect must not promise the
// execution that would follow it. The reviewer's measurement, 16 Dec.
export const NO_CONNECT_LINK_REPLY = "مش قادرة أربط التطبيق ده دلوقتي. اربط من صفحة الحساب.";

/**
 * A sentence that says it can connect, which contradicts the fallback once it goes in.
 *
 * «هقدر أربط درايف دلوقتي. الرابط التالي:» became «هقدر أربط درايف دلوقتي. مش قادرة أربط التطبيق ده
 * دلوقتي» - the promise went and the claim stayed, so the reply argued with itself. When the fallback
 * replaces a link promise, the sentences that claim a connection is possible go with it.
 */
const CONNECT_CLAIM =
  /(?:هقدر|أقدر|اقدر|نقدر|تقدر|هتقدر|ينفع|هينفع|ممكن|بتقدر|بتقدري)[^.!?؟\n]{0,20}ربط/iu;

/** The reply with a link promise removed when no link came with it. */
export function withoutEmptyLinkPromise(text: string): { text: string; removed: boolean } {
  const original = String(text ?? "");
  const urls = original.match(/https?:\/\/\S+/giu) ?? [];
  if (urls.length > 0) return { text: original, removed: false };
  if (!LINK_PROMISE.test(original)) return { text: original, removed: false };
  const parts = original.split(/(?<=[.!?؟\n])\s+/u);
  const survivors = parts.filter((sentence) => !LINK_PROMISE.test(sentence) && !CONNECT_CLAIM.test(sentence));
  const kept = dropOrphanedConnective(survivors, parts).join(" ").replace(/[ \t]{2,}/gu, " ").trim();
  const letters = kept.replace(/[^\p{L}\p{N}]/gu, "").length;
  return { text: letters > 0 ? `${kept} ${NO_CONNECT_LINK_REPLY}` : NO_CONNECT_LINK_REPLY, removed: true };
}

/**
 * A sentence that opened with «و» because it followed the one that was removed.
 *
 * «الرابط التالي: وده اللي هيحظ. والسعر 52 جنيه.» came out as «والسعر 52 جنيه. مش قادرة أربط...» - the
 * connective belongs to the sentence that went. `dropOrphanedOpening` in freshness.ts does this job for
 * the verdict; it is not on origin yet (checked every branch, 16 Dec), so the same three lines live
 * here and the guard should call that one when it lands.
 */
export function dropOrphanedConnective(survivors: string[], parts: string[]): string[] {
  if (survivors.length === 0) return survivors;
  // Nothing was dropped before the first survivor: the opening is the sentence's own.
  if (parts[0] === survivors[0]) return survivors;
  const [first, ...rest] = survivors;
  // Arabic joins «و» to the next word: «والسعر» is «و» + «السعر», with no space to split on. So the
  // joined form is only stripped when what follows is a word that can open a sentence - «ال» or one of
  // the demonstratives - and «واحد» keeps its «و».
  const trimmed = first
    .replace(/^[وف](?=(?:ال|هذا|هذه|ده|دي|هو|هي|إحنا))/u, "")
    .replace(/^(?:ثم|وبعدها|بعدها|كمان|بس|لكن)\s+/u, "");
  return trimmed.length > 0 ? [trimmed, ...rest] : survivors;
}
