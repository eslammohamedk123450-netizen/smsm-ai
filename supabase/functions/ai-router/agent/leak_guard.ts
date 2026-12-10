// supabase/functions/ai-router/agent/leak_guard.ts
//
// An answer may not carry an account identifier or a credential, whatever the evidence says.
//
// The turn that named this: at 12:17 the reviewer returned approved on a draft that printed two of the
// owner's own email addresses and ended with the sentence promising that the values were not shown. It
// could approve that because the review asks whether an answer is faithful to the evidence, and the
// evidence block it was handed held those same two addresses, so printing them read as being faithful.
// The reviewer judges shape, not content, and the last check before a person read the answer was a
// second model with the same blind spot.
//
// So this is the content check the reviewer could not make, deterministic and in front of it: does this
// answer contain something that may never appear in an answer at all, no matter where it came from?
//
// Two classes, both decided by shape rather than by a list of today's values:
//
//   address  anything that reads as an email address. The vault listing masks every label on the way
//            out of the tool, so an address in an answer is not a fact the answer was given; it is an
//            identifier that escaped.
//   key      a credential that carries a provider's own prefix, a JWT, or a bearer token.
//
// What shape cannot catch, said plainly so nobody reads this as complete: a stored value that looks
// like an ordinary word (a password, a PIN, a short passphrase) has no shape to match. That class
// needs the list of values the turn handled, and the vault tools never return values, so there is no
// list to hand this today. A number, a bare domain, a URL, a commit sha and a version are deliberately
// not caught: they are ordinary content, and a guard that withholds them costs a good answer every
// time it fires.
//
// A refusal is not a rewrite. The loop withholds the draft and says so; it never edits an identifier
// out of a sentence, because a sentence the loop repaired is a sentence nobody wrote, and a repaired
// answer that still reads as complete is the reassurance the 12:17 draft ended with.

import { maskAccountIdentifiers } from "../../_shared/account_masking.ts";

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

export type LeakGuardResult = {
  refused: boolean;
  /** One entry per distinct finding. Empty means the answer carries none of these shapes. */
  findings: LeakFinding[];
};

/** A local part, an at sign, a domain with at least one dot. ASCII, as an address that reaches a provider is. */
const ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;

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
 * Every identifier and credential this answer carries.
 *
 * Normalised first, so a fullwidth at sign or a compatibility digit cannot slip an address past a
 * pattern that only knows the ASCII forms. Deduplicated by label: the same address printed twice is
 * one defect, and the count of findings is not a measure of anything the reader needs.
 */
export function findLeakedIdentifiers(answer: string): LeakFinding[] {
  const text = String(answer ?? "").normalize("NFKC");
  if (!text.trim()) return [];
  const findings: LeakFinding[] = [];
  for (const match of text.matchAll(ADDRESS)) {
    findings.push({ kind: "address", label: maskAccountIdentifiers(match[0]) });
  }
  for (const { label, pattern } of KEY_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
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
export function leakGuard(answer: string): LeakGuardResult {
  const findings = findLeakedIdentifiers(answer);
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
