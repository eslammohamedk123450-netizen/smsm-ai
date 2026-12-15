import { isTransientProviderFailure, TRANSIENT_FAILED_TWICE } from "./transient_failure.ts";

Deno.test("a busy provider earns one more ask", () => {
  for (const text of [
    'provider_http_503: {"error":{"message":"high load"}}',
    "provider_http_429",
    "provider_http_502",
    "provider_http_504",
    "TypeError: fetch failed",
    "provider timed out after 15000ms",
  ]) {
    if (!isTransientProviderFailure(text)) throw new Error(`should be retried: ${text}`);
  }
});

Deno.test("a wrong request is not retried", () => {
  for (const text of [
    "provider_http_400: bad request",
    "provider_http_401",
    "provider_http_403",
    "provider_http_404",
    "provider_http_422: (asked for json_schema)",
    "provider returned no text",
  ]) {
    if (isTransientProviderFailure(text)) throw new Error(`must not be retried: ${text}`);
  }
});

Deno.test("the sentence after a second failure does not promise a retry will fix it", () => {
  if (!TRANSIENT_FAILED_TWICE.includes("مرتين")) throw new Error("it must say it tried twice");
  if (!TRANSIENT_FAILED_TWICE.includes("مشغولة")) throw new Error("it must say the service was busy, not that the request was wrong");
});
