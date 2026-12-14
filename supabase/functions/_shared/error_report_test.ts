import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildEnvelope, createErrorReporter, parseSentryDsn, sentryAuthHeader } from "./error_report.ts";

const noEnv = { get: () => undefined };
const DSN = "https://0123456789abcdef0123456789abcdef@o4507.ingest.sentry.io/4507654321";

function vaultWith(key: string | null) {
  return {
    rpc: (fn: string, args: Record<string, unknown>) => {
      if (fn === "suly_service_vault_list") return Promise.resolve({ data: [], error: null });
      return Promise.resolve(args.p_slot_key === "sentry" && key ? { data: key, error: null } : { data: null, error: { message: "secret_missing" } });
    },
  };
}

Deno.test("dsn: a real DSN parses into an envelope endpoint", () => {
  const dsn = parseSentryDsn(DSN);
  assertEquals(dsn?.publicKey, "0123456789abcdef0123456789abcdef");
  assertEquals(dsn?.projectId, "4507654321");
  assertEquals(dsn?.envelopeUrl, "https://o4507.ingest.sentry.io/api/4507654321/envelope/");
  assertEquals(sentryAuthHeader(dsn!).includes("sentry_key=0123456789abcdef0123456789abcdef"), true);
});

Deno.test("dsn: a token, an empty value or a bare host is not an error tracker", () => {
  assertEquals(parseSentryDsn("sntrys_eyJpYXQiOjE3MDAwMDAwMDB9_abcdefghijklmnop"), null);
  assertEquals(parseSentryDsn(""), null);
  assertEquals(parseSentryDsn("o4507.ingest.sentry.io/4507654321"), null);
  assertEquals(parseSentryDsn("https://o4507.ingest.sentry.io/4507654321"), null);
  assertEquals(parseSentryDsn("https://0123456789abcdef0123456789abcdef@localhost/1"), null);
  assertEquals(parseSentryDsn(null), null);
});

Deno.test("dsn: an http DSN is accepted, and the envelope keeps its own scheme", () => {
  const dsn = parseSentryDsn("http://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/7");
  assertEquals(dsn?.envelopeUrl, "http://o1.ingest.sentry.io/api/7/envelope/");
});

Deno.test("envelope: the event carries a code and a service, never a message", () => {
  const body = buildEnvelope({
    code: "unhandled_router_error",
    service: "ai-router",
    at: new Date("2026-12-14T01:00:00Z"),
    id: "a".repeat(32),
  });
  const [header, item, event] = body.trim().split("\n").map((line) => JSON.parse(line));
  assertEquals(header.event_id, "a".repeat(32));
  assertEquals(item.type, "event");
  assertEquals(event.message, "unhandled_router_error");
  assertEquals(event.tags, { service: "ai-router", code: "unhandled_router_error" });
  assertEquals(event.exception, undefined);
  assertEquals(event.breadcrumbs, undefined);
  assertEquals(event.user, undefined);
  assertEquals(body.includes("0123456789abcdef0123456789abcdef"), false);
});

Deno.test("reporter: an event lands on the DSN's own endpoint with the key in the header", async () => {
  const seen: { url: string; auth: string | null; body: string }[] = [];
  const reporter = createErrorReporter({
    client: vaultWith(DSN),
    userId: "user-1",
    env: noEnv,
    fetchImpl: (input, init) => {
      seen.push({
        url: String(input),
        auth: new Headers(init?.headers).get("x-sentry-auth"),
        body: String(init?.body ?? ""),
      });
      return Promise.resolve(new Response("{}", { status: 200 }));
    },
  });

  assertEquals(await reporter.report({ code: "unhandled_router_error", service: "ai-router" }), "sent");
  assertEquals(seen[0].url, "https://o4507.ingest.sentry.io/api/4507654321/envelope/");
  assertEquals(seen[0].auth?.includes("sentry_key=0123456789abcdef0123456789abcdef"), true);
  assertEquals(seen[0].body.includes("unhandled_router_error"), true);
});

Deno.test("reporter: a token-shaped key sends nothing and says why", async () => {
  let called = 0;
  const reporter = createErrorReporter({
    client: vaultWith("sntrys_eyJpYXQiOjE3MDAwMDAwMDB9_abcdefghijklmnop"),
    userId: "user-1",
    env: noEnv,
    fetchImpl: () => {
      called += 1;
      return Promise.resolve(new Response("{}", { status: 200 }));
    },
  });
  assertEquals(await reporter.report({ code: "unhandled_router_error", service: "ai-router" }), "not_a_dsn");
  assertEquals(called, 0);
});

Deno.test("reporter: no key at all is not an error and sends nothing", async () => {
  let called = 0;
  const reporter = createErrorReporter({
    client: vaultWith(null),
    userId: "user-1",
    env: noEnv,
    fetchImpl: () => {
      called += 1;
      return Promise.resolve(new Response("{}", { status: 200 }));
    },
  });
  assertEquals(await reporter.report({ code: "x", service: "ai-router" }), "no_key");
  assertEquals(called, 0);
});

Deno.test("reporter: a broken tracker is tried a few times a minute, then left alone", async () => {
  let called = 0;
  let clock = 1_000_000;
  const reporter = createErrorReporter({
    client: vaultWith(DSN),
    userId: "user-1",
    env: noEnv,
    maxPerMinute: 3,
    now: () => clock,
    fetchImpl: () => {
      called += 1;
      return Promise.resolve(new Response("boom", { status: 500 }));
    },
  });

  assertEquals(await reporter.report({ code: "a", service: "ai-router" }), "failed");
  assertEquals(await reporter.report({ code: "b", service: "ai-router" }), "failed");
  assertEquals(await reporter.report({ code: "c", service: "ai-router" }), "failed");
  assertEquals(await reporter.report({ code: "d", service: "ai-router" }), "capped");
  assertEquals(called, 3);

  clock += 61_000;
  assertEquals(await reporter.report({ code: "e", service: "ai-router" }), "failed");
  assertEquals(called, 4);
});
