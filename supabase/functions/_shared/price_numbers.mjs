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
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) return false;
    const before = at > 0 ? haystack[at - 1] : "";
    const after = haystack[at + needle.length] ?? "";
    if (!isDigit(before) && !isDigit(after)) return true;
    from = at + 1;
  }
};

/** The figures a reply states as money: a number standing next to a currency word, in the same clause. */
export const priceFiguresIn = (text) => {
  const value = String(text ?? "");
  const found = [];
  for (const match of value.matchAll(/[٠-٩۰-۹\d][٠-٩۰-۹\d.,٫]*\s*(?:جنيه|جنية|جنيهًا|ج\.م|دولار|ريال|درهم|يورو|EGP|USD|LE|L\.E)/giu)) {
    found.push(normalizeNumber(match[0].replace(/(?:جنيه|جنية|جنيهًا|ج\.م|دولار|ريال|درهم|يورو|EGP|USD|LE|L\.E)/giu, "")));
  }
  return [...new Set(found)].filter((entry) => entry.length >= 2);
};
