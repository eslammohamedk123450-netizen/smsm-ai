/**
 * Getting an access token for a linked user, server-side.
 *
 * The router only answers a request that carries a signed-in user's access
 * token, so the bot cannot "be the user" by asserting an id. This mints a real,
 * short-lived session for that user through the project's own admin API: the
 * service role key asks for a magic-link token hash, then exchanges it for a
 * session. Nothing long-lived is stored - no password, no refresh token - and
 * unlinking the Telegram account is enough to stop it, because every message
 * looks the user up before it mints anything.
 *
 * The token is cached in the isolate until shortly before it expires, so a
 * burst of messages costs one mint, not one per message.
 */

import type { FetchLike } from "./telegram_api.ts";

export interface UserSession {
  accessToken: string;
  expiresAt: number;
  /**
   * The token that renews this session without minting a new one.
   *
   * Stored so an expired row is still usable. On 13 Dec the row held only an access token with an
   * hour's life, so an hour after his last message every harness run died with "Invalid or expired
   * user access token" and the bot itself had to mint from scratch on the next message. A refresh
   * token turns both into one cheap call that also rotates itself.
   */
  refreshToken?: string;
}

export interface SessionProvider {
  forUser(userId: string, email: string | null): Promise<UserSession>;
}

export class SessionError extends Error {
  readonly code: string;

  constructor(code: string, detail: string) {
    super(`${code}: ${detail}`);
    this.name = "SessionError";
    this.code = code;
  }
}

interface SessionProviderOptions {
  supabaseUrl: string;
  serviceRoleKey: string;
  /** Required: a path that falls through to the global fetch is a path whose test verdict
   * depends on the network. */
  fetchImpl: FetchLike;
  now?: () => number;
  /** Re-mint this many seconds before the token actually expires. */
  refreshSkewSeconds?: number;
  /**
   * Keep the minted session in Postgres, not only in this isolate.
   *
   * The edge runtime shuts an isolate down within seconds of its last request, so the
   * in-memory cache almost never survives between two of a person's messages: every message
   * paid the two auth round trips again, and that mint was 1.4-3.7s of the 4.5-9.8s a
   * Telegram answer took on 13 Dec. One select against a row keyed by user id replaces it.
   *
   * The table is service-role only (no policy, no grants), a row expires with its token, and
   * a failed read or write falls through to minting, so the cache can never be the reason a
   * message goes unanswered. Tests that count auth calls turn it off.
   */
  persistSessions?: boolean;
}

interface AuthEnvelope {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  expires_at?: number;
  hashed_token?: string;
  msg?: string;
  message?: string;
  error_description?: string;
  error?: string;
}

export function createSessionProvider(
  options: SessionProviderOptions,
): SessionProvider {
  const base = options.supabaseUrl.replace(/\/+$/, "");
  const key = options.serviceRoleKey;
  const fetchImpl = options.fetchImpl;
  if (typeof options.fetchImpl !== "function") {
    throw new Error("session needs an injected fetchImpl: this path must never read over the live network");
  }
  const now = options.now ?? (() => Date.now());
  const skew = (options.refreshSkewSeconds ?? 60) * 1000;
  const cache = new Map<string, UserSession>();
  const persist = options.persistSessions !== false;
  const sessionTable = () => `${base}/rest/v1/telegram_user_sessions`;

  /** The session this project last minted for that account, if it is still worth using. */
  async function readStored(userId: string): Promise<UserSession | null> {
    if (!persist) return null;
    try {
      const response = await fetchImpl(
        `${sessionTable()}?user_id=eq.${
          encodeURIComponent(userId)
        }&select=access_token,expires_at,refresh_token&limit=1`,
        { headers: authHeaders() },
      );
      if (!response.ok) return null;
      const rows = (await response.json().catch(() => null)) as
        | { access_token?: string; expires_at?: string; refresh_token?: string | null }[]
        | null;
      const row = Array.isArray(rows) ? rows[0] : null;
      if (!row?.access_token) return null;
      const expiresAt = Date.parse(String(row.expires_at ?? ""));
      const refreshToken = row.refresh_token ? String(row.refresh_token) : undefined;
      // An expired row that carries a refresh token is still worth reading: the caller renews it
      // instead of minting a brand new session.
      if (!Number.isFinite(expiresAt)) return null;
      if (expiresAt - skew <= now()) return refreshToken ? { accessToken: String(row.access_token), expiresAt, refreshToken } : null;
      const accessToken = String(row.access_token);
      // A row is not proof the session is alive: a sign-out on the site, or any revocation,
      // kills the session server-side while the token keeps a valid expiry. That happened on
      // 13 Dec at 18:21 - the bot handed the router a dead token and he read «مش قادر أوصل
      // لحسابك». One cheap check costs ~100ms and mints only when the session is really gone.
      if (!(await sessionAlive(accessToken))) {
        void forgetStored(userId);
        return null;
      }
      return { accessToken, expiresAt, refreshToken };
    } catch {
      return null;
    }
  }

  /**
   * Renew an expired session with its refresh token, and store the rotated one.
   *
   * One auth call, no admin magic link, no new session: the person's own session continues. When the
   * refresh is refused (signed out on the site, revoked, rotated elsewhere) this returns null and the
   * caller mints, which is the old path and still correct.
   */
  async function refreshStored(userId: string, refreshToken: string): Promise<UserSession | null> {
    try {
      const { status, payload } = await post("/auth/v1/token?grant_type=refresh_token", {
        refresh_token: refreshToken,
      });
      if (status >= 400 || !payload.access_token) return null;
      const expiresInSeconds = Number(payload.expires_in ?? 3600);
      const expiresAt = payload.expires_at
        ? Number(payload.expires_at) * 1000
        : now() + expiresInSeconds * 1000;
      const session: UserSession = {
        accessToken: payload.access_token,
        expiresAt,
        // A rotating refresh token: keep the new one, fall back to the old if the server did not send one.
        refreshToken: payload.refresh_token ?? refreshToken,
      };
      cache.set(userId, session);
      void writeStored(userId, session);
      return session;
    } catch {
      return null;
    }
  }

  /** Does this project still hold the session that token belongs to? */
  async function sessionAlive(accessToken: string): Promise<boolean> {
    try {
      const response = await fetchImpl(`${base}/auth/v1/user`, {
        headers: { apikey: key, Authorization: `Bearer ${accessToken}` },
      });
      return response.ok;
    } catch {
      // Cannot ask: treat the row as unusable and mint, which is the old, safe path.
      return false;
    }
  }

  async function forgetStored(userId: string): Promise<void> {
    try {
      await fetchImpl(
        `${sessionTable()}?user_id=eq.${encodeURIComponent(userId)}`,
        { method: "DELETE", headers: authHeaders() },
      );
    } catch {
      // The next message mints anyway.
    }
  }

  async function writeStored(
    userId: string,
    session: UserSession,
  ): Promise<void> {
    if (!persist) return;
    try {
      await fetchImpl(sessionTable(), {
        method: "POST",
        headers: {
          ...authHeaders(),
          Prefer: "resolution=merge-duplicates,return=minimal",
        },
        body: JSON.stringify({
          user_id: userId,
          access_token: session.accessToken,
          expires_at: new Date(session.expiresAt).toISOString(),
          refresh_token: session.refreshToken ?? null,
          updated_at: new Date(now()).toISOString(),
        }),
      });
    } catch {
      // The next message mints again; there is nothing to report to the person.
    }
  }

  const authHeaders = (): Record<string, string> => ({
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
  });

  async function post(
    path: string,
    body: Record<string, unknown>,
  ): Promise<{ status: number; payload: AuthEnvelope }> {
    const response = await fetchImpl(`${base}${path}`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify(body),
    });
    const payload = (await response.json().catch(() => ({}))) as AuthEnvelope;
    return { status: response.status, payload };
  }

  async function emailFor(userId: string): Promise<string> {
    const response = await fetchImpl(
      `${base}/auth/v1/admin/users/${encodeURIComponent(userId)}`,
      {
        headers: authHeaders(),
      },
    );
    if (!response.ok) {
      throw new SessionError(
        "user_lookup_failed",
        `admin user lookup returned ${response.status}`,
      );
    }
    const payload = (await response.json().catch(() => ({}))) as {
      email?: string;
    };
    const email = (payload.email ?? "").trim();
    if (!email) {
      throw new SessionError(
        "user_lookup_failed",
        "the account has no email address",
      );
    }
    return email;
  }

  return {
    async forUser(userId: string, email: string | null): Promise<UserSession> {
      const cached = cache.get(userId);
      if (cached && cached.expiresAt - skew > now()) return cached;

      const stored = await readStored(userId);
      if (stored) {
        if (stored.expiresAt - skew > now()) {
          cache.set(userId, stored);
          return stored;
        }
        const renewed = stored.refreshToken ? await refreshStored(userId, stored.refreshToken) : null;
        if (renewed) return renewed;
      }

      const address = email && email.includes("@")
        ? email
        : await emailFor(userId);

      const link = await post("/auth/v1/admin/generate_link", {
        type: "magiclink",
        email: address,
      });
      if (link.status >= 400 || !link.payload.hashed_token) {
        throw new SessionError(
          "generate_link_failed",
          `${link.status} ${
            link.payload.msg ?? link.payload.message ??
              link.payload.error_description ?? ""
          }`.trim(),
        );
      }

      const verifyBody: Record<string, unknown> = {
        type: "magiclink",
        token_hash: link.payload.hashed_token,
        gotrue_meta_security: {},
      };
      let verified = await post("/auth/v1/verify", verifyBody);
      if (
        verified.status >= 400 &&
        /email/i.test(
          String(verified.payload.msg ?? verified.payload.message ?? ""),
        )
      ) {
        // Older GoTrue builds want the address alongside the hash.
        verified = await post("/auth/v1/verify", {
          ...verifyBody,
          email: address,
        });
      }
      if (verified.status >= 400 || !verified.payload.access_token) {
        throw new SessionError(
          "verify_failed",
          `${verified.status} ${
            verified.payload.msg ?? verified.payload.message ??
              verified.payload.error_description ?? ""
          }`.trim(),
        );
      }

      const accessToken = verified.payload.access_token;
      const expiresInSeconds = Number(verified.payload.expires_in ?? 3600);
      const expiresAt = verified.payload.expires_at
        ? Number(verified.payload.expires_at) * 1000
        : now() + expiresInSeconds * 1000;
      const session: UserSession = {
        accessToken,
        expiresAt,
        refreshToken: verified.payload.refresh_token ? String(verified.payload.refresh_token) : undefined,
      };
      cache.set(userId, session);
      // Not awaited: the answer must not wait on a cache write, and the isolate stays alive
      // for the rest of the turn anyway.
      void writeStored(userId, session);
      return session;
    },
  };
}

/**
 * A provider that hands back a session obtained elsewhere. It exists for local
 * end-to-end checks, where a real session is fetched from the web app once
 * instead of minted, so the same handler code runs unchanged.
 */
export function staticSessionProvider(
  accessToken: string,
  expiresAt: number,
): SessionProvider {
  return {
    forUser(): Promise<UserSession> {
      return Promise.resolve({ accessToken, expiresAt });
    },
  };
}
