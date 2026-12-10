// The one way a turn hands a person a sign-in link for an app that is not linked yet.
//
// A request that needs an app with no account linked should not send him hunting through a screen:
// the reply carries the link itself. The link is the provider's own hosted sign-in page, produced by
// the same connect action the Connected apps screen uses (`createComposioConnectLink`), so nothing
// here authors a URL. It is minted per request for the signed-in user, never stored or reused across
// people, and a failure returns no link at all rather than a placeholder.
import { createComposioConnectLink, type ComposioToolkitKey } from "./composio.ts";

/** A fresh sign-in link for this user and this app, or null when one could not be prepared. */
export async function freshConnectLink(apiKey: string, toolkit: ComposioToolkitKey, userId: string): Promise<string | null> {
  if (!apiKey.trim() || !userId.trim()) return null;
  try {
    const { redirectUrl } = await createComposioConnectLink(apiKey, toolkit, userId);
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
  return url
    ? `${head} اللينك ده بيفتح صفحة تسجيل الدخول عند الخدمة نفسها، وبعد ما تخلص هيرجعك هنا:\n${url}`
    : `${head} مقدرتش أجهّز لينك الدخول دلوقتي؛ جرّب من صفحة التطبيقات المتصلة.`;
}
