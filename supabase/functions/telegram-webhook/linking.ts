/**
 * The sign-in half of linking.
 *
 * Telegram hands a bot a numeric id and a display name - never a phone number or
 * an email - so a Telegram account has to be tied to an smsm-ai account once.
 *
 * There is no page of our own in this flow, and that is deliberate: this
 * project's functions domain answers text/plain with a sandbox CSP and nosniff,
 * so an HTML page served from here is shown to the browser as source. Instead
 * the bot's button points at /link, the function redirects straight to the
 * project's own Google sign-in with a PKCE challenge, and Google comes back to
 * /link/callback with a code. The code is exchanged server-side, so no token
 * ever passes through a browser we wrote, and the user lands back in Telegram
 * where the bot confirms the result in chat.
 */

/** A PKCE verifier: 32 random bytes, base64url, no padding. */
export function randomVerifier(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return base64Url(bytes);
}

/** S256 challenge for that verifier. */
export async function challengeFor(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return base64Url(new Uint8Array(digest));
}

export interface AuthorizeOptions {
  supabaseUrl: string;
  callbackUrl: string;
  challenge: string;
}

/** Where /link sends the browser: the project's Google sign-in, PKCE flow. */
export function authorizeUrl(options: AuthorizeOptions): string {
  const base = options.supabaseUrl.replace(/\/+$/, "");
  const params = new URLSearchParams({
    provider: "google",
    redirect_to: options.callbackUrl,
    code_challenge: options.challenge,
    code_challenge_method: "s256",
  });
  return `${base}/auth/v1/authorize?${params.toString()}`;
}

/** Where the browser lands when the flow is over: back to the bot. */
export function telegramBotUrl(username: string): string {
  return `https://t.me/${username.replace(/^@/, "")}`;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(
    /=+$/,
    "",
  );
}
