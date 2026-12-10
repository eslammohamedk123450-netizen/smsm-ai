// apps/mobile/src/lib/errors/report-client-failure.ts
//
// The app's half of the one rule: when the app itself shows the pressure sentence, the cause has to
// be written down. The router writes its own causes; this reports the failures the router never sees,
// because the request never reached it or the reply never arrived intact.
//
// The rule this file lives or dies by: a reporting path that can break the thing it reports on is
// worse than no reporting. So it is fire and forget in the strictest sense - it never awaits, never
// retries, never throws, never surfaces anything, and gives up after two and a half seconds. If the
// endpoint is down, slow, or answers 500, the person sees exactly what they would have seen without
// it: the one sentence, once.

import Constants from "expo-constants";

import { env } from "../../config/env";
import { supabase } from "../supabase/client";

/** The failures the app can see and the server cannot. Must match the endpoint's closed list. */
export type ClientFailureCode =
  | "offline"
  | "timeout"
  | "broken_reply"
  | "empty_reply"
  | "http_5xx"
  | "sse_parse"
  | "unknown_code";

/** Where the person was. */
export type ClientSurface = "chat" | "media" | "library" | "auth";

export const CLIENT_FAILURE_FUNCTION = "client-failure-report";

/** How long the report may take before it is abandoned. Nothing waits on it, but nothing should pile up. */
const REPORT_TIMEOUT_MS = 2500;

/** The app's own version, as the store and the build know it. */
function appVersion(): string {
  const version = Constants.expoConfig?.version;
  return typeof version === "string" && version.trim() ? version.trim() : "0.0.0";
}

function platformName(): "ios" | "android" | "web" {
  const os = Constants.platform?.ios ? "ios" : Constants.platform?.android ? "android" : "web";
  return os;
}

/**
 * Report one failure. Returns immediately, always. Called from the same place that shows the
 * sentence, and only for a failure that shows it: a refusal that keeps its own words is not an error
 * and is never reported.
 */
export function reportClientFailure(input: {
  code: ClientFailureCode;
  surface: ClientSurface;
  requestId?: string | null;
  occurredAt?: string | null;
}): void {
  try {
    const run = async () => {
      const { data, error } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (error || !token) return;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REPORT_TIMEOUT_MS);
      try {
        // The same shape the chat request uses, so the report goes through the path that is already
        // known to work on every platform, with the abort signal in hand.
        await fetch(`${env.edgeFunctionBaseUrl}/${CLIENT_FAILURE_FUNCTION}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            apikey: env.supabaseAnonKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            code: input.code,
            surface: input.surface,
            platform: platformName(),
            app_version: appVersion(),
            request_id: input.requestId ?? null,
            occurred_at: input.occurredAt ?? new Date().toISOString(),
          }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
    };
    // Deliberately not awaited: the person is reading a sentence, not waiting on a report.
    void run().catch(() => undefined);
  } catch {
    // Never, under any circumstance, does reporting a failure produce one.
  }
}
