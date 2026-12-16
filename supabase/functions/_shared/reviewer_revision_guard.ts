// A reviewer may shorten, reorder and refuse. It may not introduce a claim.
//
// Measured 16 Dec 21:13Z: the reviewer rewrote an answer with no sourced price into «الدولار النهاردة
// تقريبًا حوالي 48.50 جنيه في البنك المركزي» - a figure, an authority and a day, none of them in the
// draft and none of them in a row. A guard that invents is worse than no guard: the person reads a
// number nobody returned and it carries the reviewer's approval.
//
// So the revision is compared with what it was given. Every figure, date and source in the revision
// has to already be in the draft or in the rows behind it. Nothing is edited out: a revision that
// adds one is not used at all, and the draft stands.

export type IntroducedClaim = {
  kind: "figure" | "date" | "source";
  /** The claim as it appeared, for the gate row. A claim is not a secret, so it is kept. */
  value: string;
};

const FIGURE = /\d+(?:[.,]\d+)?/g;
const MONTHS = "(?:يناير|فبراير|مارس|أبريل|ابريل|مايو|يونيو|يوليو|أغسطس|اغسطس|سبتمبر|أكتوبر|اكتوبر|نوفمبر|ديسمبر)";
const DATE_WITH_MONTH = new RegExp(`\\d{1,2}\\s*${MONTHS}(?:\\s*\\d{4})?`, "g");
const MONTH_WITH_YEAR = new RegExp(`${MONTHS}\\s*\\d{4}`, "g");
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/g;
const SOURCE = /\b(?:https?:\/\/[^\s)\]"'<>]+|www\.[^\s)\]"'<>]+)\b/g;
const BARE_DOMAIN = /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|eg|io|ai|co|info|gov|edu)\b/gi;

/** Every figure, date and source in one text, normalised so «48.50» and «48,50» compare equal. */
function claimsIn(text: string): Map<string, IntroducedClaim> {
  const found = new Map<string, IntroducedClaim>();
  const add = (kind: IntroducedClaim["kind"], value: string) => {
    const key = `${kind}:${value.trim().toLowerCase().replace(",", ".")}`;
    if (!found.has(key)) found.set(key, { kind, value: value.trim() });
  };
  for (const match of text.matchAll(DATE_WITH_MONTH)) add("date", match[0]);
  for (const match of text.matchAll(MONTH_WITH_YEAR)) add("date", match[0]);
  for (const match of text.matchAll(ISO_DATE)) add("date", match[0]);
  for (const match of text.matchAll(SOURCE)) add("source", match[0]);
  for (const match of text.matchAll(BARE_DOMAIN)) add("source", match[0]);
  for (const match of text.matchAll(FIGURE)) {
    // A single digit is a list number, not a claim; a figure worth sourcing has two digits or a decimal.
    if (!/[.,]/.test(match[0]) && match[0].length < 2) continue;
    add("figure", match[0]);
  }
  return found;
}

/**
 * What the revision claims that it was not given. Empty means the revision only reshaped its material.
 */
export function introducedClaims(revised: string, given: { draft: string; rows: readonly string[] }): IntroducedClaim[] {
  const allowed = new Set<string>();
  for (const text of [given.draft, ...given.rows]) {
    for (const key of claimsIn(String(text ?? "")).keys()) allowed.add(key);
  }
  const out: IntroducedClaim[] = [];
  for (const [key, claim] of claimsIn(String(revised ?? ""))) {
    if (!allowed.has(key)) out.push(claim);
  }
  return out;
}

/** Whether the reviewer's revision may replace the draft at all. */
export function revisionIsFaithful(revised: string, given: { draft: string; rows: readonly string[] }): boolean {
  return introducedClaims(revised, given).length === 0;
}

/**
 * Whether the reviewer has anything to do.
 *
 * A chat-shaped turn that ran no tool and states no figure, date or source has nothing a reviewer can
 * check: on 16 Dec the revision stage cost 12.6s a call on turns like that. A turn that used a tool, or
 * that states any of those three, keeps its reviewer - that is the case the stage exists for.
 */
export function reviewIsNeeded(input: { toolStepsRan: number; answer: string }): boolean {
  if (Math.max(0, Math.floor(input.toolStepsRan)) > 0) return true;
  return claimsIn(String(input.answer ?? "")).size > 0;
}
