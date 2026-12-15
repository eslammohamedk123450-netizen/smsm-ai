// supabase/functions/ai-router/skills/families/account_masking.ts
//
// What leaves the vault tool must not carry an account identifier.
//
// Measured 2026-12-10 on the owner's own vault: 29 of 37 entry labels contain an email address,
// because that is how he names a secret when the same service has more than one account. The vault
// listing quoted those labels verbatim into the text a model reads, and one answer copied two of the
// addresses into the chat while still ending with the sentence promising that values are not shown.
// The value redaction was never broken; the label was the leak.
//
// So the rule is about the shape of what leaves the tool, not about today's list of labels: no
// label, grant name or entry name leaves this tool carrying something that reads as an address.
//
// Masking rather than deleting, because an entry has to stay identifiable: the answer must still be
// able to say "the one you named with your gmail address" without printing it, and the person's own
// vault keeps his naming untouched because that is his data, not ours to rewrite.

/**
 * An address: a local part, an at sign, and a domain with at least one dot.
 * ASCII only, because an address that reaches a provider is ASCII in practice, and a looser pattern
 * would eat Arabic text around it.
 */
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;

/** A bare domain: at least one label and a TLD of two or more letters, with no at sign. */
const BARE_DOMAIN_PATTERN = /(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}/g;

/** The first characters of the local part, so two entries on the same domain stay distinguishable. */
function visibleStart(local: string): string {
  const alphanumeric = local.replace(/[^A-Za-z0-9]/g, "");
  return alphanumeric.slice(0, 2) || local.slice(0, 1);
}

/**
 * Every address in a piece of text, lowercased and deduplicated.
 *
 * The one definition of "an address" in this codebase: the mask below uses it, the answer guard uses
 * it to ask which addresses an answer carries, and the vault module uses it to build the set of
 * addresses his own entries are named with. A second pattern anywhere would drift.
 */
export function addressesIn(text: string): string[] {
  if (!text) return [];
  const found = new Set<string>();
  for (const match of String(text).normalize("NFKC").matchAll(EMAIL_PATTERN)) found.add(match[0].toLowerCase());
  return [...found];
}

/**
 * Mask every address in a piece of text, keeping the shape of the sentence and enough of the address
 * to tell one entry from another. The domain's first label survives as a word ("gmail"), which is
 * what lets an answer say which account a secret belongs to without writing the address.
 */
export function maskAccountIdentifiers(text: string): string {
  if (!text) return text;
  const withoutAddresses = text.replace(EMAIL_PATTERN, (match) => {
    const at = match.lastIndexOf("@");
    const local = match.slice(0, at);
    const domain = match.slice(at + 1);
    const domainHead = domain.split(".")[0] || domain;
    return `${visibleStart(local)}••• at ${domainHead}`;
  });
  return withoutAddresses.replace(BARE_DOMAIN_PATTERN, (match) => {
    const labels = match.split(".");
    return `•••.${labels[labels.length - 1]}`;
  });
}

/**
 * A value inside a label is still a value.
 *
 * The masking above removes account identifiers. It does not remove a secret, and a secret can end
 * up in a label: an entry named after the key it holds ("OpenRouter sk-or-v1-…"), or a value pasted
 * into the label field by mistake. The listing quotes labels, so the rule has to be about the shape
 * of what leaves, not about today's labels: nothing that reads as a credential leaves in a label.
 *
 * This is a shape detector, not a proof: it catches the prefixes providers actually use, a bearer
 * token, a JWT, a credential in a query string, and a long run of hex or base64. A value that looks
 * like ordinary words is not caught here, and the honest statement of this rule is "a
 * credential-shaped value never leaves in a label".
 */
const VALUE_PATTERNS: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{8,}/g,
  /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{8,}/g,
  /\bsb_[A-Za-z0-9_-]{12,}/g,
  /\bgsk_[A-Za-z0-9_-]{8,}/g,
  /\bxai-[A-Za-z0-9_-]{8,}/g,
  /\bAIza[0-9A-Za-z_-]{10,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{16,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{16,}/g,
  /\bglpat-[A-Za-z0-9_-]{12,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  /(?:[?&](?:key|api_key|apikey|access_token|token)=)[^&\s]+/gi,
  // A long run of hex, or of base64 without hyphens, is a value rather than a name. Hyphenated
  // names are left alone on purpose: `supabase-service-role-key-2026-12` is a label, not a secret.
  /\b[0-9a-fA-F]{32,}\b/g,
  /\b(?=[A-Za-z0-9+/]*[0-9])(?=[A-Za-z0-9+/]*[A-Z])(?=[A-Za-z0-9+/]*[a-z])[A-Za-z0-9+/]{32,}={0,2}/g,
];

/** Removes credential-shaped runs from text that is about to be shown, keeping the rest readable. */
export function maskSecretShapedValues(text: string): string {
  if (!text) return text;
  let masked = String(text);
  for (const pattern of VALUE_PATTERNS) masked = masked.replace(pattern, "[value removed]");
  return masked;
}

/**
 * Everything that must never leave in a label: values first, then identifiers.
 *
 * The order matters for one case: a JWT is two base64 segments and a dot, which the address mask
 * reads as a domain and would eat half of before the value pattern ever sees it. Removing values
 * first keeps the whole credential out and leaves a marker where it was.
 */
export function maskVaultText(text: string): string {
  return maskAccountIdentifiers(maskSecretShapedValues(text));
}
