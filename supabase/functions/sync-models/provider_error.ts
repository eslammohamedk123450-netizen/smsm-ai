/**
 * What a provider said when it refused a model-list request, in one readable line.
 *
 * The discovery call used to drop the raw body into the warning after a 240-character
 * cut, which for a JSON error is usually the opening braces and none of the reason, and
 * which redacted only Google-style keys. This pulls the provider's own message out of
 * the body, collapses it to a single line, and removes anything key-shaped first.
 */

const REDACTIONS: Array<[RegExp, string]> = [
  // Google AI Studio keys.
  [/AIza[\w-]{10,}/gi, "[redacted]"],
  // OpenAI-style and most vendor keys.
  [/\b(?:sk|rk|pk|key)-[A-Za-z0-9_-]{8,}/g, "[redacted]"],
  // Bearer tokens echoed back in a body.
  [/\bBearer\s+[A-Za-z0-9._-]{8,}/gi, "Bearer [redacted]"],
  // A bare JWT, which is what several gateways return in an error payload.
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, "[redacted]"],
];

/** The provider's own message, one line, with anything key-shaped removed. */
export function providerErrorSummary(raw: string, limit = 300): string {
  let text = raw ?? "";
  for (const [pattern, replacement] of REDACTIONS) text = text.replace(pattern, replacement);

  // A JSON error usually carries the reason in one field; the surrounding braces are noise.
  const trimmed = text.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const error = parsed.error;
      const candidate =
        typeof error === "string"
          ? error
          : error && typeof error === "object"
            ? (error as Record<string, unknown>).message
            : null;
      const message = candidate ?? parsed.message ?? parsed.detail ?? parsed.error_description;
      if (typeof message === "string" && message.trim()) text = message;
    } catch {
      // Not JSON after all: keep the text as it came.
    }
  }

  return text.replace(/\s+/g, " ").trim().slice(0, limit);
}
