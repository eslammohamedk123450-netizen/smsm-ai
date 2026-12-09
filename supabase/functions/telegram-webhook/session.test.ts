import { createSessionProvider, SessionError } from "./session.ts";
import { assert, assertEquals, assertIncludes } from "./test_support.ts";

interface Recorded {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function makeProvider(
  options: {
    email?: string | null;
    expiresIn?: number;
    verifyStatus?: number;
    linkStatus?: number;
  } = {},
) {
  const calls: Recorded[] = [];
  let clock = 1_800_000_000_000;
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
      if (url.includes("/admin/users/")) {
        return Promise.resolve(
          Response.json({ id: "user-1", email: "person@example.com" }),
        );
      }
      if (url.endsWith("/auth/v1/admin/generate_link")) {
        const status = options.linkStatus ?? 200;
        return Promise.resolve(
          Response.json(
            status === 200
              ? { hashed_token: "hash-123" }
              : { msg: "Email address is invalid" },
            { status },
          ),
        );
      }
      if (url.endsWith("/auth/v1/verify")) {
        const status = options.verifyStatus ?? 200;
        return Promise.resolve(
          Response.json(
            status === 200
              ? {
                access_token: "minted-token",
                expires_in: options.expiresIn ?? 3600,
              }
              : { msg: "Token has expired or is invalid" },
            { status },
          ),
        );
      }
      return Promise.resolve(Response.json({}, { status: 404 }));
    },
  });
  return {
    provider,
    calls,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

Deno.test("a session is minted with the two admin calls, in order", async () => {
  const { provider, calls } = makeProvider();
  const session = await provider.forUser("user-1", "person@example.com");

  assertEquals(session.accessToken, "minted-token");
  assertEquals(calls.length, 2);
  assertEquals(
    calls[0].url,
    "https://project.supabase.co/auth/v1/admin/generate_link",
  );
  assertEquals(calls[0].body, {
    type: "magiclink",
    email: "person@example.com",
  });
  assertEquals(calls[1].url, "https://project.supabase.co/auth/v1/verify");
  assertEquals(calls[1].body, {
    type: "magiclink",
    token_hash: "hash-123",
    gotrue_meta_security: {},
  });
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
  assertEquals(
    calls[0].url,
    "https://project.supabase.co/auth/v1/admin/users/user-1",
  );
  assertEquals(calls[1].body, {
    type: "magiclink",
    email: "person@example.com",
  });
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
