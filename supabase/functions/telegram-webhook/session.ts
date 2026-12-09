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
  fetchImpl?: FetchLike;
  now?: () => number;
  /** Re-mint this many seconds before the token actually expires. */
  refreshSkewSeconds?: number;
}

interface AuthEnvelope {
  access_token?: string;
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
  const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const now = options.now ?? (() => Date.now());
  const skew = (options.refreshSkewSeconds ?? 60) * 1000;
  const cache = new Map<string, UserSession>();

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
      const session: UserSession = { accessToken, expiresAt };
      cache.set(userId, session);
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
