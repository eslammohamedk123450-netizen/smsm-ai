// Nothing that leaves a provider call may carry the key that made it.
//
// A provider key travels either in a header (safe) or in the URL (Gemini: `?key=...`). When a
// request fails at the transport layer, the thrown error's message often quotes the full URL,
// which means the key lands in a string that a caller may log, return in a tool result, or paste
// into a chat answer. The same is true of a response body that echoes the request, and of any
// `Authorization: Bearer` header echoed by a proxy.
//
// So every error string that leaves a provider adapter passes through `redactSecrets` first. It
// takes the key that was used, so the exact value is removed wherever it appears, and it also
// strips the shapes that carry a credential without knowing which one it was.

const QUERY_SECRET = /([?&](?:key|api[_-]?key|apikey|token|access[_-]?token|auth|secret)=)[^&#\s"']*/gi;
const BEARER = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi;
const KNOWN_PREFIXES = /\b(?:sk-[A-Za-z0-9_-]{8,}|sntrys_[A-Za-z0-9_-]{8,}|sntryu_[A-Za-z0-9_-]{8,}|github_pat_[A-Za-z0-9_]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|AIza[A-Za-z0-9_-]{10,}|xox[baprs]-[A-Za-z0-9-]{8,}|hf_[A-Za-z0-9]{8,})/g;

const REDACTED = "[redacted]";
const MAX_LENGTH = 500;

/**
 * A provider error message with every credential removed.
 *
 * `known` is the key the call used. It is removed by exact match first, because a value can appear
 * in a form the shapes below do not recognise. Short strings are skipped: a 3-character "key" would
 * mangle ordinary words.
 */
export function redactSecrets(input: unknown, known?: string | null): string {
  let text = input instanceof Error ? input.message : String(input ?? "");

  const secret = typeof known === "string" ? known.trim() : "";
  if (secret.length >= 8) {
    text = text.split(secret).join(REDACTED);
    // A URL-encoded copy of the same value, as a query string would carry it.
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) text = text.split(encoded).join(REDACTED);
  }

  text = text
    .replace(QUERY_SECRET, `$1${REDACTED}`)
    .replace(BEARER, `$1${REDACTED}`)
    .replace(KNOWN_PREFIXES, REDACTED);

  return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH)}…` : text;
}

/** The same redaction for a URL, so a request can be logged or reported without its key. */
export function redactUrl(url: string, known?: string | null): string {
  return redactSecrets(url, known);
}

/**
 * The message a failed provider call throws, with the key that made the call taken out of it.
 *
 * The throw site is one line in ai-router, and it used to put the provider's own body into the
 * error: `provider_http_503: <body>`. That string then went two places, and both of them are exits
 * a person can read or a log can keep. The answer side is caught by provider_text, which replaces an
 * answer that IS a provider error - but a log line is never caught by anything, which is how a key
 * sits in a log for a month without a test failing.
 *
 * So the redaction happens where the string is built, not where it is shown: every exit downstream
 * carries the redacted text because there is no unredacted text to carry.
 */
export function providerFailureText(
  status: number,
  body: string,
  key?: string | null,
  structuredMode?: string,
): string {
  const clean = body ? redactSecrets(body, key) : "";
  const asked = structuredMode && structuredMode !== "none" ? ` (asked for ${structuredMode})` : "";
  return `provider_http_${status}${clean ? `: ${clean}` : ""}${asked}`;
}
