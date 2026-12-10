import { env } from "../../config/env";

type Fetcher = (input: string, init?: Record<string, unknown>) => Promise<unknown>;

/**
 * How long one warm instance is assumed to last.
 *
 * The chat router's instance is dropped after roughly a minute without a request, so a second
 * warm-up inside this window buys nothing and would only be one more request from the person's
 * connection. Forty-five seconds sits inside the measured window: warm at 45s of idle, cold again
 * at 60s.
 */
const REARM_AFTER_MS = 45_000;

let lastWarmAt = Number.NEGATIVE_INFINITY;

/**
 * Ask the chat router to start up while the person is still typing.
 *
 * Measured: the first request to the router after it has been idle costs about 3.3 seconds before
 * a single byte comes back, and every message paid that before its own request could leave. The
 * cost is the instance starting, not the network and not the phone, so paying it early is free.
 *
 * The request is deliberately the cheapest one the router answers: a plain-text body, no token,
 * no preflight. The router rejects it before it reads, stores or bills anything, and nothing about
 * the answer is used here. Every failure, synchronous or not, is swallowed: a warm-up that shows an
 * error or costs a credit is worse than the wait it removes.
 */
export function prewarmChatRouter(
  fetchImpl: Fetcher = ((input, init) => (globalThis.fetch as unknown as Fetcher)(input, init)),
  now: () => number = Date.now,
): void {
  if (!env.isConfigured) return;
  const at = now();
  if (at - lastWarmAt < REARM_AFTER_MS) return;
  lastWarmAt = at;
  try {
    void Promise.resolve(fetchImpl(`${env.edgeFunctionBaseUrl}/ai-router`, {
      method: "POST",
      // Simple request, so the browser sends no preflight of its own; the reply is unreadable on
      // purpose and a refused reply raises nothing.
      mode: "no-cors",
      headers: { "Content-Type": "text/plain" },
      body: "{}",
      cache: "no-store",
    })).catch(() => undefined);
  } catch {
    // A missing fetch or a blocked origin is the same as a warm-up that did not happen.
  }
}

/** Forget the last warm-up. Tests only. */
export function resetChatRouterPrewarm(): void {
  lastWarmAt = Number.NEGATIVE_INFINITY;
}
