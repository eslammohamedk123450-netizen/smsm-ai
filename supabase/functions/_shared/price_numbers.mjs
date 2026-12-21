// One normaliser and one whole-number test, imported by both the sentence that writes a price and the
// gate that judges it.
//
// Owner's finding, 21 Dec, the third time the same defect wore a different coat: the sentence and the
// harness each had their own copy of "is this figure on that page", and the gate's copy passed a reply
// whose only match was the year inside «٢١ ديسمبر ٢٠٢٦». Two copies of one rule are two rules, and the
// hour they disagree in is the hour the defect gets through. So the rule lives here once, in plain
// JavaScript both runtimes import: Deno for the sentence, Node for the gate.

/**
 * The user agent that opens a source page, one constant for the reader and for the gate that checks the
 * same page. Measured 21 Dec: the sentence's reader opened almasryalyoum and found 54.16, the harness's own
 * Mozilla string was refused, and the gate called a correct reply red. Two strings that must agree are one
 * string.
 */
export const PAGE_USER_AGENT = "suly-egypt-grounding/1.0 (+https://suly.cloud)";

/** Arabic-Indic and Extended Arabic-Indic digits to ASCII, the Arabic decimal separator to a full stop, thousands separators out. */
export const normalizeNumber = (value) =>
  String(value ?? "")
    .replace(/[٠-٩]/gu, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/gu, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/٫/gu, ".")
    .replace(/[,٬\s]/gu, "")
    .trim();

/**
 * The figure appears in the text as a number of its own.
 *
 * A plain `includes` matched «٢٠» inside «2026-12-21», which is the whole of the defect: the dollar answer
 * served «20 جنيه» out of a date. A hit counts only when the characters on both sides are not digits.
 */
export const appearsAsNumber = (haystack, needle) => {
  if (!needle || needle.length === 0) return false;
  const isDigit = (character) => character.length === 1 && character >= "0" && character <= "9";
  // A decimal point joins two numbers into one: «85» inside «120.85» and «5» inside «0.5» are the same
  // family as «20» inside «2026». Owner's finding, 21 Dec. A full stop that ends a sentence is not a
  // decimal point, so it is only a boundary when a digit follows it.
  const joinsLeft = (index) => isDigit(haystack[index - 1] ?? "") ||
    ((haystack[index - 1] === "." || haystack[index - 1] === ",") && isDigit(haystack[index - 2] ?? ""));
  const joinsRight = (index) => isDigit(haystack[index] ?? "") ||
    ((haystack[index] === "." || haystack[index] === ",") && isDigit(haystack[index + 1] ?? ""));
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) return false;
    if (!joinsLeft(at) && !joinsRight(at + needle.length)) return true;
    from = at + 1;
  }
};

/**
 * The figures a reply states as a price.
 *
 * A number next to a currency word first. When the reply carries no currency word but does name a source,
 * the numbers in it are the price: «الدولار النهاردة ٥٠٫٨٥ من المصرف المركزي» is a correct price answer and
 * the row says the page carried it - refusing it would be the gate failing a good reply. Owner's ruling,
 * 21 Dec.
 */
export const priceFiguresIn = (text) => {
  const value = String(text ?? "");
  const CURRENCY = /(?:جنيه|جنية|جنيهًا|ج\.م|دولار|ريال|درهم|يورو|EGP|USD|LE|L\.E)/giu;
  const found = [];
  for (const match of value.matchAll(/[٠-٩۰-۹\d][٠-٩۰-۹\d.,٫]*\s*(?:جنيه|جنية|جنيهًا|ج\.م|دولار|ريال|درهم|يورو|EGP|USD|LE|L\.E)/giu)) {
    found.push(normalizeNumber(match[0].replace(CURRENCY, "")));
  }
  const withCurrency = [...new Set(found)].filter((entry) => entry.length >= 2);
  if (withCurrency.length > 0) return withCurrency;
  // No currency word: the numbers count only when the reply names where they came from.
  const namesSource = /\b[a-z0-9-]+(?:\.[a-z0-9-]+)+\b/iu.test(value) || /(?:بحسب|من|وفق|حسب)\s+\S/u.test(value);
  if (!namesSource) return [];
  const bare = [...String(value).matchAll(/[٠-٩۰-۹\d][٠-٩۰-۹\d.,٫]*/gu)]
    .map((match) => normalizeNumber(match[0]))
    .filter((entry) => entry.length >= 2 && !/^(?:19|20)\d{2}$/u.test(entry));
  return [...new Set(bare)];
};
