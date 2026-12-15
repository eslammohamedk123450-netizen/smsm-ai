import { isTransientProviderFailure } from "./transient_failure.ts";

Deno.test("a busy provider earns one more ask", () => {
  for (const text of [
    'provider_http_503: {"error":{"message":"high load"}}',
    "provider_http_429",
    "provider_http_502",
    "provider_http_504",
    "TypeError: fetch failed",
    "fetch failed",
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
    "provider timed out after 15000ms",
  ]) {
    if (isTransientProviderFailure(text)) throw new Error(`must not be retried: ${text}`);
  }
});
