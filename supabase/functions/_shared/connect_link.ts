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
