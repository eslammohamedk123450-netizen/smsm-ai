// Error reports to the project's error tracker.
//
// The one thing this module has to get right is what it does *not* send. A crash inside a turn can
// carry a person's message, an email body, an address, a key. So an event here carries a code the
// code chose (`unhandled_router_error`), which service raised it, and nothing else: no exception
// message, no stack with arguments in it, no request body, no user identifier beyond the account id
// the platform already knows.
//
// The second thing: a key that is not a DSN is not an error tracker. A DSN is the only credential
// that can ingest an event; an API token cannot, and a reporter that "works" with one would be a
// path that silently never reports. `parseSentryDsn` decides, and a value that does not parse sends
// nothing at all.
//
// Third: a broken turn must not turn into a flood. The reporter keeps a small budget per isolate per
// minute, counts by code, and stops sending once the budget is gone.
import { SERVICE_SLOTS, serviceKeyChain } from "./service_keys.ts";

export type SentryDsn = {
  publicKey: string;
  host: string;
  projectId: string;
  /** `<origin>/api/<project>/envelope/`, the endpoint that accepts an event. */
  envelopeUrl: string;
};

/**
 * A DSN looks like `https://<public key>@o<org>.ingest.<region>.sentry.io/<project id>`.
 *
 * Anything else (a `sntrys_` API token, an empty string, a bare host) is refused: it cannot ingest
 * an event, and pretending otherwise would hide that error tracking is not actually set up.
 */
export function parseSentryDsn(value: unknown): SentryDsn | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (raw.length < 20 || raw.length > 512) return null;
  if (!raw.startsWith("http://") && !raw.startsWith("https://")) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const publicKey = url.username;
  const projectId = url.pathname.replace(/^\/+|\/+$/g, "");
  const host = url.hostname.toLowerCase();
  if (!publicKey || !/^[0-9a-f]{16,64}$/i.test(publicKey)) return null;
  if (!projectId || !/^\d{1,12}$/.test(projectId)) return null;
  if (!host || host === "localhost" || !host.includes(".")) return null;
  const origin = `${url.protocol}//${host}${url.port ? `:${url.port}` : ""}`;
  return { publicKey, host, projectId, envelopeUrl: `${origin}/api/${projectId}/envelope/` };
}

/** The headers an envelope needs: the public key travels here, never in the body. */
export function sentryAuthHeader(dsn: SentryDsn): string {
  return `Sentry sentry_version=7, sentry_key=${dsn.publicKey}, sentry_client=solina-edge/1.0`;
}

function eventId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The envelope body: three lines, as the protocol wants them - the header, the item header, and the
 * event. Everything in the event is a code the caller chose.
 */
export function buildEnvelope(input: {
  code: string;
  service: string;
  environment?: string;
  at?: Date;
  id?: string;
}): string {
  const id = input.id ?? eventId();
  const at = (input.at ?? new Date()).toISOString();
  const header = JSON.stringify({ event_id: id, sent_at: at });
  const item = JSON.stringify({ type: "event" });
  const event = JSON.stringify({
    event_id: id,
    timestamp: at,
    platform: "javascript",
    level: "error",
    logger: "solina",
    environment: input.environment ?? "production",
    tags: { service: input.service, code: input.code },
    // Deliberately no exception value, no breadcrumbs and no user object: the code says what broke,
    // and anything more would be a person's content leaving the product.
    message: input.code,
  });
  return `${header}\n${item}\n${event}\n`;
}

export type ReportOutcome = "sent" | "failed" | "no_key" | "not_a_dsn" | "capped";

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export type ErrorReporter = {
  report(input: { code: string; service: string; userId?: string }): Promise<ReportOutcome>;
};

/**
 * A reporter bound to one vault client, with a budget of `maxPerMinute` events per isolate.
 *
 * The budget is spent by attempts, not by successes: a tracker that is down must not be retried on
 * every failing turn either.
 */
export function createErrorReporter(options: {
  client: unknown;
  userId: string;
  /** Required: a reporter that falls through to the global fetch reports over the live network. */
  fetchImpl: FetchLike;
  env?: { get: (key: string) => string | undefined };
  maxPerMinute?: number;
  now?: () => number;
}): ErrorReporter {
  const env = options.env ?? Deno.env;
  const now = options.now ?? (() => Date.now());
  const maxPerMinute = Math.max(1, options.maxPerMinute ?? 10);
  let windowStart = 0;
  let spent = 0;

  return {
    async report(input) {
      const at = now();
      if (at - windowStart >= 60_000) {
        windowStart = at;
        spent = 0;
      }
      if (spent >= maxPerMinute) return "capped";

      let value: string | null = null;
      try {
        const chain = await serviceKeyChain(options.client, options.userId, SERVICE_SLOTS.errors, { env });
        value = (await chain.next())?.key ?? null;
      } catch {
        value = null;
      }
      if (!value) return "no_key";
      const dsn = parseSentryDsn(value);
      if (!dsn) return "not_a_dsn";

      spent += 1;
      const fetchImpl: FetchLike = options.fetchImpl;
      if (typeof fetchImpl !== "function") {
        throw new Error("createErrorReporter needs an injected fetchImpl: a report must never go over the live network");
      }
      try {
        const response = await fetchImpl(dsn.envelopeUrl, {
          method: "POST",
          headers: {
            "content-type": "application/x-sentry-envelope",
            "x-sentry-auth": sentryAuthHeader(dsn),
          },
          body: buildEnvelope({ code: input.code, service: input.service, at: new Date(at) }),
          signal: AbortSignal.timeout(5_000),
        });
        return response.ok ? "sent" : "failed";
      } catch {
        return "failed";
      }
    },
  };
}

/**
 * The account whose vault holds the platform's own keys, used when a failure has no request context
 * of its own (a webhook that could not even read the update). One constant, imported by everything
 * that needs it, so the gateway lane and this one cannot drift apart.
 */
export { PLATFORM_OWNER_USER_ID } from "./owner.ts";

/** One budget for the whole isolate, shared by every call site that reports a failure. */
const sharedBudget = { windowStart: 0, spent: 0 };
const SHARED_MAX_PER_MINUTE = 10;

/**
 * Report one failure with the isolate's shared budget.
 *
 * This is the call site form: a top-level catch has no reporter of its own to keep, and a fresh
 * budget per failure would be no budget at all. Never awaited by a caller that is about to answer a
 * person - a report must not add a second of latency to an error reply.
 */
export async function reportFailure(input: {
  client: unknown;
  userId: string;
  code: string;
  service: string;
  /** Required: see createErrorReporter. */
  fetchImpl: FetchLike;
  env?: { get: (key: string) => string | undefined };
}): Promise<ReportOutcome> {
  const at = Date.now();
  if (at - sharedBudget.windowStart >= 60_000) {
    sharedBudget.windowStart = at;
    sharedBudget.spent = 0;
  }
  if (sharedBudget.spent >= SHARED_MAX_PER_MINUTE) return "capped";
  sharedBudget.spent += 1;
  const reporter = createErrorReporter({
    client: input.client,
    userId: input.userId,
    fetchImpl: input.fetchImpl,
    env: input.env,
    // The budget was already spent above; this one is per reporter and would reset on every call.
    maxPerMinute: 1,
  });
  return await reporter.report({ code: input.code, service: input.service });
}
