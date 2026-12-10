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
