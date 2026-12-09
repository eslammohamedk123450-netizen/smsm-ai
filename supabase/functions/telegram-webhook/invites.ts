/**
 * An invite, as the bot sees it: a link the invites lane owns.
 *
 * Canonical shape is https://solina.suly.cloud/invite?code=XXXXXXXXXX. The site
 * is a static export, so a path segment has no file behind it and would always
 * 404; the query form is a real file. The code is 10 characters from
 * ABCDEFGHJKLMNPQRSTUVWXYZ23456789 (no 0/O, no 1/I), parsed case-insensitively
 * and ignoring punctuation.
 *
 * The bot never redeems an invite and never fetches the page for its content:
 * it recognises the link, answers with the same code in canonical form, and
 * lets their page do the Google sign-in. A bot that spent codes itself would be
 * a second signup flow, and there is only meant to be one.
 */

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 10;
const INVITE_HOST = "solina.suly.cloud";
const INVITE_PATH = `https://${INVITE_HOST}/invite`;

const CODE = `[${ALPHABET}]{${CODE_LENGTH}}`;

/** The canonical link: /invite?code=… */
const CANONICAL = new RegExp(
  `(?:https?:\\/\\/)?(?:www\\.)?${INVITE_HOST.replace(/\./g, "\\.")}/invite\\?([^\\s"'<>]+)`,
  "i",
);

/** The old path form, still accepted on the way in, never emitted. */
const LEGACY = new RegExp(
  `(?:https?:\\/\\/)?(?:www\\.)?${INVITE_HOST.replace(/\./g, "\\.")}/invite/([A-Za-z0-9]{${CODE_LENGTH}})`,
  "i",
);

const BARE_CODE = new RegExp(`^(${CODE})$`, "i");

export interface Invite {
  code: string;
  url: string;
}

/** The invite in a message, normalised, or null if there is not one. */
export function findInvite(text: string): Invite | null {
  const canonical = CANONICAL.exec(text);
  if (canonical) {
    const code = new URLSearchParams(canonical[1]).get("code");
    const invite = code ? inviteFor(code) : null;
    if (invite) return invite;
  }

  const legacy = LEGACY.exec(text);
  if (legacy) {
    const invite = inviteFor(legacy[1]);
    if (invite) return invite;
  }

  // Someone may paste just the code. Only the whole message counts, so an
  // ordinary word can never be mistaken for one.
  const bare = BARE_CODE.exec(text.trim());
  if (bare) return inviteFor(bare[1]);
  return null;
}

export function inviteUrl(code: string): string {
  return `${INVITE_PATH}?code=${code}`;
}

function inviteFor(raw: string): Invite | null {
  const code = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length !== CODE_LENGTH) return null;
  for (const character of code) {
    if (!ALPHABET.includes(character)) return null;
  }
  return { code, url: inviteUrl(code) };
}

export interface InviteGateOptions {
  /** HEAD first: a probe must never be the thing that spends a code. */
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  now?: () => number;
  /** How long a "the page answers" result is trusted. */
  liveTtlMs?: number;
  /** How long a "not yet" result is trusted. Short: the page must heal itself. */
  downTtlMs?: number;
  timeoutMs?: number;
}

export interface InviteGate {
  isLive(code: string): Promise<boolean>;
}

/**
 * Is the invites lane's page answering for this code?
 *
 * The bot must not hand anyone a dead link, and it must not need a redeploy
 * when the page ships. So the answer is cached for minutes, not for the life of
 * the process: a 404 that turns into a working page starts working on its own.
 * HEAD, not GET, because a GET may be what spends the code.
 */
export function createInviteGate(options: InviteGateOptions = {}): InviteGate {
  const doFetch = options.fetchImpl ??
    ((input: string, init?: RequestInit) => fetch(input, init));
  const now = options.now ?? (() => Date.now());
  const liveTtlMs = options.liveTtlMs ?? 30 * 60_000;
  const downTtlMs = options.downTtlMs ?? 5 * 60_000;
  const timeoutMs = options.timeoutMs ?? 2_500;
  const cache = new Map<string, { live: boolean; checkedAt: number }>();

  return {
    async isLive(code: string): Promise<boolean> {
      const cached = cache.get(code);
      if (cached) {
        const ttl = cached.live ? liveTtlMs : downTtlMs;
        if (now() - cached.checkedAt < ttl) return cached.live;
      }
      let live = false;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await doFetch(inviteUrl(code), {
          method: "HEAD",
          redirect: "follow",
          signal: controller.signal,
        });
        live = response.status === 200;
      } catch {
        live = false;
      } finally {
        clearTimeout(timer);
      }
      cache.set(code, { live, checkedAt: now() });
      return live;
    },
  };
}

export type InviteIntent = "balance" | "link";

/**
 * What he is asking for, when he is asking about his own invites.
 *
 * Deliberately narrow: a message has to be about invites, and a plain "send me
 * a link" is not, because it could mean anything. Everything else still goes to
 * the agent.
 */
const LINK_INTENT =
  /((لينك|رابط|كود)\s*(ال)?دعو|دعو(ة|ه)\s*جد(ي|ي)دة|invite\s*(link|code)|(ابعت|هات|عايز|عاوز|ممكن|اديني|اعمل|جيب)[^\n]{0,25}(لينك|رابط)[^\n]{0,25}دعو)/i;

const BALANCE_INTENT =
  /(كام\s*دعو|دعواتي|رصيد\s*(ال)?دعوات|فاضل[^\n]{0,10}دعو|باقي[^\n]{0,10}دعو|invites?\s+(left|remaining)\b)/i;

export function inviteIntent(text: string): InviteIntent | null {
  const value = text.trim();
  if (value.length === 0) return null;
  if (LINK_INTENT.test(value)) return "link";
  if (BALANCE_INTENT.test(value)) return "balance";
  return null;
}
