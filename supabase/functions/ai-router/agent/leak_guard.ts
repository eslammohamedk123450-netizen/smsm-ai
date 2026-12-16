// supabase/functions/ai-router/agent/leak_guard.ts
//
// An answer may not carry one of his own identifiers, or a credential of any kind.
//
// The turn that named this: at 12:17Z the reviewer returned approved on a draft that printed two of
// the owner's own email addresses and ended with the sentence promising that the values were not
// shown. It could approve that because the review asks whether an answer is faithful to the evidence,
// and the evidence block it was handed held those same addresses, so printing them read as being
// faithful. The reviewer judges shape, not content, and the last check before a person read the answer
// was a second model with the same blind spot.
//
// So this is the content check the reviewer could not make, deterministic and in front of it. It is
// two rules, and they are deliberately not the same rule, because the two things are not the same:
//
//   credential  blanket. A prefixed key, a JWT or a bearer token is never something a person should
//               read back, whatever the context, so any of those refuses the answer.
//   address     precise. An address is refused only when it is one of the ones his own vault entries
//               are named with - the leak that actually shipped, and the only one seen. Any other
//               address passes, because "what is this person's email", "what is the support address"
//               and "which address did this come from" are ordinary work, and a guard that refuses
//               them trades a leak for a product that will not answer.
//
// The set comes from `listUserVaultLabelAddresses`, which reads the addresses inside his labels and
// returns nothing else. The definition of "an address" is `addressesIn` in the shared masking module,
// the same one the vault tool masks with, so the guard and the tool cannot drift.
//
// What shape cannot catch, said plainly so nobody reads this as complete: a stored value that looks
// like an ordinary word (a password, a PIN, a short passphrase) has no shape to match. That class
// needs the list of values the turn handled, and the vault tools never return values, so there is no
// list to hand this today. A number, a bare domain, a URL, a commit sha and a version are deliberately
// not caught: they are ordinary content.
//
// A refusal is not a rewrite. The loop withholds the draft and says so; it never edits an identifier
// out of a sentence, because a sentence the loop repaired is a sentence nobody wrote, and a repaired
// answer that still reads as complete is the reassurance the 12:17Z draft ended with.

import { addressesIn, maskAccountIdentifiers } from "../../_shared/account_masking.ts";

export type LeakKind = "address" | "key";

export type LeakFinding = {
  kind: LeakKind;
  /**
   * What was found, in a form that may be written to a log: an address is masked the same way the
   * vault tool masks it, and a credential is named by its shape and length, never by its characters.
   * A finding that carried the address itself would copy the leak into the cause row.
   */
  label: string;
};

export type LeakGuardOptions = {
  /**
   * The addresses his own vault entries are named with, lowercased, as
   * `listUserVaultLabelAddresses` returns them. Only these refuse an answer. Empty or missing means
   * no address refuses, which is the rule: an address that is not his is ordinary content.
   */
  ownAddresses?: string[];
  /**
   * The host of this project, and the id of the person the answer is for. Together with the signed
   * object path they identify a link this system minted for this user, whose `token` is a JWT by
   * design. Without both, no link is recognised and every JWT still refuses: the allowance is about
   * the link we created, never about the shape of the string.
   */
  projectHost?: string;
  userId?: string;
};

export type LeakGuardResult = {
  refused: boolean;
  /** One entry per distinct finding. Empty means the answer carries none of these shapes. */
  findings: LeakFinding[];
};

/**
 * Credentials with a fixed, published shape.
 *
 * Each entry needs the provider's own prefix and a minimum length, so an ordinary word that happens to
 * start with the same two letters is not a finding. A bare long string is not here on purpose: the
 * shapes below are the ones that can be recognised without guessing at entropy, and guessing is what
 * would eat a commit sha or an id.
 */
const KEY_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: "openai-key", pattern: /\bsk-(?:ant-|or-v1-|proj-)?[A-Za-z0-9_-]{16,}/g },
  { label: "groq-key", pattern: /\bgsk_[A-Za-z0-9]{20,}/g },
  { label: "xai-key", pattern: /\bxai-[A-Za-z0-9]{20,}/g },
  { label: "nvidia-key", pattern: /\bnvapi-[A-Za-z0-9_-]{20,}/g },
  { label: "google-api-key", pattern: /\bAIza[0-9A-Za-z_-]{30,}/g },
  { label: "aws-access-key", pattern: /\bAKIA[0-9A-Z]{16}\b/g },
  { label: "github-token", pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}/g },
  { label: "github-fine-grained-token", pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}/g },
  { label: "slack-token", pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { label: "supabase-token", pattern: /\bsbp_[A-Za-z0-9]{20,}/g },
  { label: "supabase-secret", pattern: /\bsb_secret_[A-Za-z0-9_-]{10,}/g },
  { label: "telegram-bot-token", pattern: /\b\d{8,10}:AA[A-Za-z0-9_-]{30,}/g },
  // A JWT: three base64url segments. Supabase's anon and service keys are this shape.
  { label: "jwt", pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  { label: "bearer-token", pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/gi },
];

/**
 * The tokens of the links this system signed, for this person, in this text.
 *
 * A signed storage link carries its signature as a `token` query parameter, and that signature is a
 * JWT. On 16 Dec that made the guard swallow two whole image replies: `identifiers=key:jwt (380
 * chars)`, where the 380 characters were our own signature on our own link.
 *
 * Recognised narrowly, on purpose: our project host, the signed-object path, and the person's own
 * folder inside it. A JWT that is not the token of exactly that link still refuses, so this cannot be
 * widened into "any JWT is fine".
 */
export function ownSignedLinkTokens(text: string, options: LeakGuardOptions = {}): Set<string> {
  const tokens = new Set<string>();
  const host = String(options.projectHost ?? "").trim().toLowerCase();
  const userId = String(options.userId ?? "").trim().toLowerCase();
  if (!host || !userId) return tokens;
  for (const match of text.matchAll(/https?:\/\/[^\s)\]"'<>]+/g)) {
    let parsed: URL;
    try { parsed = new URL(match[0]); } catch { continue; }
    if (parsed.host.toLowerCase() !== host) continue;
    if (!parsed.pathname.startsWith("/storage/v1/object/sign/")) continue;
    if (!parsed.pathname.toLowerCase().includes(`/${userId}/`)) continue;
    const token = parsed.searchParams.get("token");
    if (token) tokens.add(token);
  }
  return tokens;
}

/**
 * Every identifier this answer must not carry: a credential of any kind, and an address that is one of
 * his own. Deduplicated by label, so the same address printed twice is one defect.
 */
export function findLeakedIdentifiers(answer: string, options: LeakGuardOptions = {}): LeakFinding[] {
  const text = String(answer ?? "").normalize("NFKC");
  if (!text.trim()) return [];
  const findings: LeakFinding[] = [];
  const own = new Set((options.ownAddresses ?? []).map((address) => address.trim().toLowerCase()).filter(Boolean));
  if (own.size > 0) {
    for (const address of addressesIn(text)) {
      if (!own.has(address)) continue;
      findings.push({ kind: "address", label: maskAccountIdentifiers(address) });
    }
  }
  const ownSignedTokens = ownSignedLinkTokens(text, options);
  for (const { label, pattern } of KEY_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      // Our own signature on our own signed link is not a leak. Every other JWT still is.
      if (label === "jwt" && ownSignedTokens.has(match[0])) continue;
      findings.push({ kind: "key", label: `${label} (${match[0].length} chars)` });
    }
  }
  const seen = new Set<string>();
  return findings.filter((finding) => {
    const key = `${finding.kind}:${finding.label}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Does this answer carry something that may never appear in an answer? */
export function leakGuard(answer: string, options: LeakGuardOptions = {}): LeakGuardResult {
  const findings = findLeakedIdentifiers(answer, options);
  return { refused: findings.length > 0, findings };
}

/**
 * The same answer with the identifiers taken out, for a log column.
 *
 * The cause row has to keep enough of the draft to judge the refusal, and it must not become the second
 * copy of the leak. An address keeps the masked form the vault tool already uses; a credential keeps
 * its shape name and loses every character of itself.
 */
export function redactLeakedIdentifiers(answer: string): string {
  let text = String(answer ?? "");
  if (!text.trim()) return text;
  for (const { label, pattern } of KEY_PATTERNS) {
    text = text.replace(pattern, `[${label} redacted]`);
  }
  return maskAccountIdentifiers(text);
}
