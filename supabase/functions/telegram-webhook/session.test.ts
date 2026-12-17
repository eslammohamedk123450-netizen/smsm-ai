import { createSessionProvider, SessionError } from "./session.ts";
import { assert, assertEquals, assertIncludes } from "./test_support.ts";

interface Recorded {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function makeProvider(options: { email?: string | null; expiresIn?: number; verifyStatus?: number; linkStatus?: number } = {}) {
  const calls: Recorded[] = [];
  let clock = 1_800_000_000_000;
  const provider = createSessionProvider({
    supabaseUrl: "https://project.supabase.co",
    serviceRoleKey: "service-role-key",
    // These tests count auth calls; the Postgres cache has its own tests below.
    persistSessions: false,
    now: () => clock,
    fetchImpl: (url, init) => {
      calls.push({
        url,
        method: String(init?.method ?? "GET"),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {},
      });
      if (url.includes("/admin/users/")) {
        return Promise.resolve(Response.json({ id: "user-1", email: "person@example.com" }));
      }
      if (url.endsWith("/auth/v1/admin/generate_link")) {
        const status = options.linkStatus ?? 200;
        return Promise.resolve(
          Response.json(status === 200 ? { hashed_token: "hash-123" } : { msg: "Email address is invalid" }, { status }),
        );
      }
      if (url.endsWith("/auth/v1/verify")) {
        const status = options.verifyStatus ?? 200;
        return Promise.resolve(
          Response.json(
            status === 200
              ? { access_token: "minted-token", expires_in: options.expiresIn ?? 3600 }
              : { msg: "Token has expired or is invalid" },
            { status },
          ),
        );
      }
      return Promise.resolve(Response.json({}, { status: 404 }));
    },
  });
  return { provider, calls, advance: (ms: number) => { clock += ms; } };
}

Deno.test("a session is minted with the two admin calls, in order", async () => {
  const { provider, calls } = makeProvider();
  const session = await provider.forUser("user-1", "person@example.com");

  assertEquals(session.accessToken, "minted-token");
  assertEquals(calls.length, 2);
  assertEquals(calls[0].url, "https://project.supabase.co/auth/v1/admin/generate_link");
  assertEquals(calls[0].body, { type: "magiclink", email: "person@example.com" });
  assertEquals(calls[1].url, "https://project.supabase.co/auth/v1/verify");
  assertEquals(calls[1].body, { type: "magiclink", token_hash: "hash-123", gotrue_meta_security: {} });
  for (const call of calls) {
    assertEquals(call.headers.apikey, "service-role-key");
    assertEquals(call.headers.Authorization, "Bearer service-role-key");
  }
});

Deno.test("the minted session is cached until shortly before it expires", async () => {
  const { provider, calls, advance } = makeProvider();
  await provider.forUser("user-1", "person@example.com");
  await provider.forUser("user-1", "person@example.com");
  assertEquals(calls.length, 2, "a second message must not mint again");

  advance(3600_000 - 30_000);
  await provider.forUser("user-1", "person@example.com");
  assertEquals(calls.length, 4, "inside the refresh window it mints again");
});

Deno.test("a missing email is looked up from the admin API", async () => {
  const { provider, calls } = makeProvider();
  await provider.forUser("user-1", null);
  assertEquals(calls[0].url, "https://project.supabase.co/auth/v1/admin/users/user-1");
  assertEquals(calls[1].body, { type: "magiclink", email: "person@example.com" });
});

Deno.test("a failed generate_link surfaces as a SessionError the bot can explain", async () => {
  const { provider } = makeProvider({ linkStatus: 422 });
  try {
    await provider.forUser("user-1", "person@example.com");
    throw new Error("expected the mint to fail");
  } catch (error) {
    assert(error instanceof SessionError, "expected a SessionError");
    assertEquals(error.code, "generate_link_failed");
    assertIncludes(error.message, "422");
  }
});

Deno.test("a failed verify surfaces as a SessionError too", async () => {
  const { provider } = makeProvider({ verifyStatus: 403 });
  try {
    await provider.forUser("user-1", "person@example.com");
    throw new Error("expected the mint to fail");
  } catch (error) {
    assert(error instanceof SessionError, "expected a SessionError");
    assertEquals(error.code, "verify_failed");
  }
});

/** A provider whose only fetch is the session table, plus whatever the test adds. */
function makePersistedProvider(options: {
  row?: { access_token: string; expires_at: string; refresh_token?: string | null } | null;
  /** What /auth/v1/token?grant_type=refresh_token answers. */
  refresh?: { status?: number; access_token?: string; refresh_token?: string } | null;
  clock?: number;
  /** Whether the project still holds the session behind a stored token. */
  alive?: boolean;
}) {
  const calls: Recorded[] = [];
  const clock = options.clock ?? 1_800_000_000_000;
  const provider = createSessionProvider({
    supabaseUrl: "https://project.supabase.co",
    serviceRoleKey: "service-role-key",
    now: () => clock,
    fetchImpl: (url, init) => {
      calls.push({
        url,
        method: String(init?.method ?? "GET"),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: init?.body
          ? JSON.parse(String(init.body)) as Record<string, unknown>
          : {},
      });
      if (url.includes("/rest/v1/telegram_user_sessions")) {
        const method = String(init?.method ?? "GET");
        if (method === "POST" || method === "DELETE") {
          return Promise.resolve(new Response("", { status: 201 }));
        }
        return Promise.resolve(Response.json(options.row ? [options.row] : []));
      }
      if (url.endsWith("/auth/v1/user")) {
        return Promise.resolve(
          new Response(
            JSON.stringify(
              options.alive === false
                ? { code: 403, error_code: "session_not_found" }
                : { id: "user-1" },
            ),
            { status: options.alive === false ? 403 : 200 },
          ),
        );
      }
      if (url.includes("/auth/v1/token?grant_type=refresh_token")) {
        if (!options.refresh) return Promise.resolve(Response.json({}, { status: 400 }));
        const status = options.refresh.status ?? 200;
        return Promise.resolve(
          Response.json(
            status === 200
              ? { access_token: options.refresh.access_token ?? "renewed-token", refresh_token: options.refresh.refresh_token ?? "rotated-refresh", expires_in: 3600 }
              : { error: "invalid_grant" },
            { status },
          ),
        );
      }
      if (url.endsWith("/auth/v1/admin/generate_link")) {
        return Promise.resolve(Response.json({ hashed_token: "hash-123" }));
      }
      if (url.endsWith("/auth/v1/verify")) {
        return Promise.resolve(
          Response.json({ access_token: "minted-token", expires_in: 3600 }),
        );
      }
      return Promise.resolve(Response.json({}, { status: 404 }));
    },
  });
  return { provider, calls, clock };
}

Deno.test("an expired row renews itself instead of minting a new session", async () => {
  const base = 1_800_000_000_000;
  const { provider, calls } = makePersistedProvider({
    clock: base,
    alive: true,
    row: {
      access_token: "dead-token",
      expires_at: new Date(base - 60_000).toISOString(),
      refresh_token: "stored-refresh",
    },
    refresh: { access_token: "renewed-token", refresh_token: "rotated-refresh" },
  });
  const session = await provider.forUser("user-1", "person@example.com");
  assertEquals(session.accessToken, "renewed-token");
  assertEquals(session.refreshToken, "rotated-refresh");
  assertEquals(calls.filter((call) => call.url.includes("grant_type=refresh_token")).length, 1);
  assertEquals(calls.filter((call) => call.url.endsWith("/auth/v1/admin/generate_link")).length, 0);
  assertEquals(calls.filter((call) => call.url.endsWith("/auth/v1/verify")).length, 0);
  const write = calls.filter((call) => call.method === "POST" && call.url.includes("/rest/v1/telegram_user_sessions")).pop();
  assert(write !== undefined, "the renewed session was not stored");
  assertEquals(write!.body.refresh_token, "rotated-refresh");
});

Deno.test("a refused refresh falls back to minting, so a message is never lost", async () => {
  const base = 1_800_000_000_000;
  const { provider, calls } = makePersistedProvider({
    clock: base,
    alive: true,
    row: {
      access_token: "dead-token",
      expires_at: new Date(base - 60_000).toISOString(),
      refresh_token: "revoked-refresh",
    },
    refresh: { status: 400 },
  });
  const session = await provider.forUser("user-1", "person@example.com");
  assertEquals(session.accessToken, "minted-token");
  assertEquals(calls.filter((call) => call.url.endsWith("/auth/v1/admin/generate_link")).length, 1);
});

Deno.test("a live session row is used instead of minting again", async () => {
  const base = 1_800_000_000_000;
  const { provider, calls } = makePersistedProvider({
    clock: base,
    alive: true,
    row: {
      access_token: "stored-token",
      expires_at: new Date(base + 1_800_000).toISOString(),
    },
  });
  const session = await provider.forUser("user-1", "person@example.com");
  assertEquals(session.accessToken, "stored-token");
  assertEquals(calls.length, 2, "one select and one liveness check, no mint");
  assertIncludes(calls[0].url, "/rest/v1/telegram_user_sessions");
});

Deno.test("an expired row mints, and the fresh session is written back", async () => {
  const base = 1_800_000_000_000;
  const { provider, calls } = makePersistedProvider({
    clock: base,
    row: {
      access_token: "stale-token",
      expires_at: new Date(base - 1000).toISOString(),
    },
  });
  const session = await provider.forUser("user-1", "person@example.com");
  assertEquals(session.accessToken, "minted-token");
  await new Promise((resolve) => setTimeout(resolve, 5));
  const write = calls.find((call) =>
    call.method === "POST" && call.url.includes("telegram_user_sessions")
  );
  assert(write, "the minted session must be written for the next message");
  assertEquals(write!.body.access_token, "minted-token");
  assertEquals(write!.body.user_id, "user-1");
});

Deno.test("a cache that cannot be read still answers the message", async () => {
  const provider = createSessionProvider({
    supabaseUrl: "https://project.supabase.co",
    serviceRoleKey: "service-role-key",
    fetchImpl: (url) => {
      if (url.includes("/rest/v1/telegram_user_sessions")) {
        return Promise.resolve(new Response("nope", { status: 403 }));
      }
      if (url.endsWith("/auth/v1/admin/generate_link")) {
        return Promise.resolve(Response.json({ hashed_token: "hash-123" }));
      }
      if (url.endsWith("/auth/v1/verify")) {
        return Promise.resolve(
          Response.json({ access_token: "minted-token", expires_in: 3600 }),
        );
      }
      return Promise.resolve(Response.json({}, { status: 404 }));
    },
  });
  const session = await provider.forUser("user-1", "person@example.com");
  assertEquals(session.accessToken, "minted-token");
});

Deno.test("a stored token whose session was revoked is replaced, not handed on", async () => {
  // 13 Dec 18:21: the row was unexpired but the session behind it was gone, and the bot handed
  // the router a dead token. The person read «مش قادر أوصل لحسابك» while his link was intact.
  const base = 1_800_000_000_000;
  const { provider, calls } = makePersistedProvider({
    clock: base,
    alive: false,
    row: {
      access_token: "revoked-token",
      expires_at: new Date(base + 1_800_000).toISOString(),
    },
  });
  const session = await provider.forUser("user-1", "person@example.com");
  assertEquals(session.accessToken, "minted-token");
  const forget = calls.find((call) => call.method === "DELETE");
  assert(forget, "a dead row is deleted so the next message does not read it again");
  await new Promise((resolve) => setTimeout(resolve, 5));
  const write = calls.find((call) =>
    call.method === "POST" && call.url.includes("telegram_user_sessions")
  );
  assert(write, "the fresh session replaces it");
});

// Added with the conversion on 17 Dec. This one gets a plant because production was running on the
// fallback: telegram-webhook/index.ts built the provider with no fetch at all, so the live network was
// the path, not a hypothetical.
Deno.test("the session provider refuses to be built without an injected fetch", () => {
  let threw = false;
  try {
    createSessionProvider({
      supabaseUrl: "https://project.supabase.co",
      serviceRoleKey: "service",
      fetchImpl: undefined as never,
    });
  } catch (error) {
    threw = true;
    assert(String(error).includes("needs an injected fetchImpl"), String(error));
  }
  assert(threw, "the provider was built without a fetch instead of refusing");
});
