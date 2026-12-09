/**
 * An invite, as the bot sees it: a link the invites lane owns.
 *
 * The code is 10 characters from ABCDEFGHJKLMNPQRSTUVWXYZ23456789 (no 0/O, no
 * 1/I), parsed case-insensitively and ignoring punctuation. The bot never
 * redeems an invite and never fetches the page: it recognises the link, answers
 * with the same link cleaned up, and lets their page do the Google sign-in. A
 * bot that spent codes itself would be a second signup flow, and there is only
 * meant to be one.
 */

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 10;
const INVITE_HOST = "solina.suly.cloud";

const CODE = `[${ALPHABET}]{${CODE_LENGTH}}`;

/** Any casing, an optional scheme, and stray punctuation around the code. */
const INVITE_URL = new RegExp(
  `(?:https?://)?(?:www\\.)?${INVITE_HOST.replace(/\./g, "\\.")}/invite/(${CODE})`,
  "i",
);

const BARE_CODE = new RegExp(`^(${CODE})$`, "i");

export interface Invite {
  code: string;
  url: string;
}

/** The invite in a message, normalised, or null if there is not one. */
export function findInvite(text: string): Invite | null {
  const url = INVITE_URL.exec(text);
  if (url) return inviteFor(url[1]);

  // Someone may paste just the code. Only the whole message counts, so an
  // ordinary word can never be mistaken for one.
  const bare = BARE_CODE.exec(text.trim());
  if (bare) return inviteFor(bare[1]);
  return null;
}

function inviteFor(raw: string): Invite | null {
  const code = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length !== CODE_LENGTH) return null;
  for (const character of code) {
    if (!ALPHABET.includes(character)) return null;
  }
  return { code, url: `https://${INVITE_HOST}/invite/${code}` };
}
