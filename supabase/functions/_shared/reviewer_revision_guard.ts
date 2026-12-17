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

/**
 * The same number written in words and in digits is the same number.
 *
 * Measured 16 Dec 23:44Z: the stored reply said «وبعد عشر دقايق هذكرك», the reviewer's revision wrote
 * it as «10 دقايق», and the guard refused the revision for introducing figure:10 - a number that was
 * already in the reply it was revising. The turn then failed review for not mentioning the delay the
 * draft had just been refused for restating. Both sides are read through this before any claim is
 * compared, so a number already present in words counts as present.
 */
const NUMBER_WORDS: ReadonlyArray<[RegExp, string]> = [
  [/(?:^|\s)(?:عشر|عشرة|١٠|10)(?=\s|$)/gu, " 10 "],
  [/(?:^|\s)(?:تسعة|تسع|٩|9)(?=\s|$)/gu, " 9 "],
  [/(?:^|\s)(?:ثمانية|تمانية|٨|8)(?=\s|$)/gu, " 8 "],
  [/(?:^|\s)(?:سبعة|سبع|٧|7)(?=\s|$)/gu, " 7 "],
  [/(?:^|\s)(?:ستة|ست|٦|6)(?=\s|$)/gu, " 6 "],
  [/(?:^|\s)(?:خمسة|خمس|٥|5)(?=\s|$)/gu, " 5 "],
  [/(?:^|\s)(?:أربعة|اربعة|أربع|٤|4)(?=\s|$)/gu, " 4 "],
  [/(?:^|\s)(?:ثلاثة|تلاتة|٣|3)(?=\s|$)/gu, " 3 "],
  [/(?:^|\s)(?:اتنين|اثنين|دقيقتين|٢|2)(?=\s|$)/gu, " 2 "],
  [/(?:^|\s)(?:واحد|١|1)(?=\s|$)/gu, " 1 "],
  [/(?:^|\s)(?:ten)(?=\s|$)/giu, " 10 "],
  [/(?:^|\s)(?:nine)(?=\s|$)/giu, " 9 "],
  [/(?:^|\s)(?:eight)(?=\s|$)/giu, " 8 "],
  [/(?:^|\s)(?:seven)(?=\s|$)/giu, " 7 "],
  [/(?:^|\s)(?:six)(?=\s|$)/giu, " 6 "],
  [/(?:^|\s)(?:five)(?=\s|$)/giu, " 5 "],
  [/(?:^|\s)(?:four)(?=\s|$)/giu, " 4 "],
  [/(?:^|\s)(?:three)(?=\s|$)/giu, " 3 "],
  [/(?:^|\s)(?:two)(?=\s|$)/giu, " 2 "],
  [/(?:^|\s)(?:one)(?=\s|$)/giu, " 1 "],
];

/** Arabic-Indic digits read as the digits they are, and a number written in words reads as its digit. */
function normaliseNumbers(text: string): string {
  const ascii = String(text ?? "").replace(/[\u0660-\u0669]/gu, (digit) => String(digit.charCodeAt(0) - 0x0660));
  return NUMBER_WORDS.reduce((text, [pattern, digit]) => text.replace(pattern, digit), ascii);
}

/** Every figure, date and source in one text, normalised so «48.50» and «48,50» compare equal. */
function claimsIn(raw: string): Map<string, IntroducedClaim> {
  const text = normaliseNumbers(raw);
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
