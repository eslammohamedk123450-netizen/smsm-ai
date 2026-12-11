/**
 * The public door an invite link opens. The link is the whole feature: it carries the code, and the
 * page behind it starts the same Google sign-in the app uses, so an invited person ends up with the
 * same account in the site, the app and Telegram.
 *
 * Nothing here touches storage or the network: it is the shape of a code and the shape of a link, so
 * it can be tested on its own.
 */
export const INVITE_PATH = "/invite";

/** The address a person sees. Never a provider name, never a deployment host. */
export const INVITE_PUBLIC_ORIGIN = "https://solina.suly.cloud";

/** The query parameter the site reads a code from. */
export const INVITE_PARAM = "invite";

/** Same alphabet as the database: no 0/O and no 1/I, so a code can be read out loud. */
export const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const INVITE_CODE_LENGTH = 10;

/**
 * A code as it comes off a link or out of somebody's mouth: upper-cased, punctuation dropped, and
 * rejected unless it is exactly one code from the alphabet. Anything else is not a code, and the
 * page says so instead of calling the database with junk.
 */
export function normalizeInviteCode(raw: unknown): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length !== INVITE_CODE_LENGTH) return null;
  for (const character of code) {
    if (!INVITE_ALPHABET.includes(character)) return null;
  }
  return code;
}

/**
 * The link the inviter copies and sends. `origin` is the page they are standing on, when it has one.
 *
 * The code rides on the site's own page as `?invite=`, not on a path segment and not on `?code=`.
 * Two reasons, both measured: the site is a single static page, so `/invite/<code>` has no file
 * behind it and answers 404 to the HEAD check the bot makes before it offers a link; and `code` is
 * the parameter Supabase's Google round trip comes back on, so a link using it collides with the
 * callback on the same URL. `/invite` still answers, as a page that forwards an older `?code=` link
 * to this one, so a link sent before the change keeps working.
 */
export function buildInviteLink(code: string, origin?: string | null): string {
  const base = ((origin ?? "").trim() || INVITE_PUBLIC_ORIGIN).replace(/\/+$/, "");
  return `${base}/?${INVITE_PARAM}=${encodeURIComponent(code)}`;
}
