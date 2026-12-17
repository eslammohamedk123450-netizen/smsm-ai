// supabase/functions/_shared/arabic_normalize.ts
//
// The same Arabic word, written the way people actually write it, reduced to one form before a list
// gets to see it.
//
// Measured on 14 Dec: «ظبطلي السيرة الذاتية» matched nothing anywhere in the product. The lists knew
// «سيرة ذاتية» and Arabic writes the definite article on the front of both words, so a whole family was
// unreachable by its own name. The article is not a typo and it is not a variant: it is how the language
// is written, and every Arabic family had the same hole.
//
// This module is the one place that knows how to remove the things that vary. It does three things and
// nothing else:
//   * drops what is decoration: diacritics, tatweel, the superscript alef;
//   * unifies the letters that are written more than one way: أ إ آ ٱ -> ا, ى -> ي, ة -> ه;
//   * removes the affixes that carry no meaning for a list: the definite article «ال» at the front, and
//     the possessive endings at the back (ي، ها، هم، هن، كم، نا، ك، ه).
//
// Two rules keep it honest, and both are tested:
//   1. It never guesses. A token it cannot reduce comes back with `stem: null` and the reason, and the
//      caller can see that instead of believing a normalisation happened. Text normalisation keeps such
//      a token exactly as it was, so an English word or a number is untouched.
//   2. It only ever adds matches. The matcher tests the raw text as well as the normalised text, so a
//      list written the old way keeps working while it is migrated, and a word this module reduces too
//      far cannot take away a match that the raw form already had.

/** Diacritics, tatweel and the superscript alef: written, not meant. */
const DECORATION = /[\u064B-\u0652\u0670\u0640]/g;

/** Fold only spelling variations, without removing articles or endings. */
export function foldArabicCliticSpelling(text: string): string {
  return text.replace(DECORATION, "").replace(/[أإآٱ]/gu, "ا");
}

/**
 * A possible verb base before an attached object or recipient pronoun. This is not a
 * dictionary stem: the caller must find the whole base in its own vocabulary. A four-letter
 * minimum keeps short nouns and particles from becoming unrelated roots. Match longer
 * recipient endings first so «ابعتلهم» does not stop at «ابعتل».
 */
export function arabicCliticBase(word: string): string | null {
  const letters = foldArabicCliticSpelling(word);
  return /^([ء-ي]{4,}?)(?:(?:هو?|ها|هم)?ل(?:هم|هن|ها|نا|كم|ه|ك|ي)|هم|هن|ها|كم|وا|ي)$/u.exec(letters)?.[1] ?? null;
}

export type NormalizeFailure = "not_arabic" | "too_short";

export interface NormalizedToken {
  /** The token exactly as it arrived. */
  raw: string;
  /** The form the lists are written against, or null when this token has no usable stem. */
  stem: string | null;
  /** Why there is no stem. Null on a token that normalised. */
  failed: NormalizeFailure | null;
}

/**
 * Possessive and object endings, longest first.
 *
 * A final «ه» is deliberately absent. After ة is unified with ه there is no way to tell a feminine
 * marker from a third-person possessive, and the feminine is far more common in these lists: stripping
 * it turned «سيره» into «سير» and «ملاحظه» into «ملاحظ», which is a different word.
 *
 * «نا» is deliberately absent too: in «اتكلمنا» it is the plural ending of the verb, and stripping it
 * put the word «اتكلم» back into the media list, which is how a conversation about a film entered the
 * tool loop with nothing to call. A raw list that says «مواعيد» already matches «مواعيدنا».
 *
 * «ي» is applied only to tokens of five letters or more, because it is the ending of every nisba
 * adjective in the language («عربي», «مصري») and stripping it there would fold half the vocabulary into
 * a three-letter stem.
 */
const SUFFIXES: ReadonlyArray<{ suffix: string; minRawLength: number }> = [
  { suffix: "ها", minRawLength: 5 },
  { suffix: "هم", minRawLength: 5 },
  { suffix: "هن", minRawLength: 5 },
  { suffix: "كم", minRawLength: 5 },
  { suffix: "ك", minRawLength: 4 },
  { suffix: "ي", minRawLength: 5 },
];

/** The shortest stem worth matching: two letters is a preposition, not a word. */
const MIN_STEM = 2;

const ARABIC_LETTER = /[\u0621-\u064A]/u;

/** One token, reduced, with the reason when it could not be. */
export function normalizeToken(raw: string): NormalizedToken {
  const source = String(raw ?? "").trim();
  if (!source) return { raw: source, stem: null, failed: "too_short" };
  if (!ARABIC_LETTER.test(source)) return { raw: source, stem: null, failed: "not_arabic" };

  let token = source.replace(DECORATION, "");
  // Letters written more than one way.
  token = token.replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627").replace(/\u0649/g, "\u064A");

  // The feminine marker is part of the word, not an ending: it is protected before any suffix is cut,
  // and only then unified with ه so that «سيرة» and «سيره» land on the same stem.
  const feminine = token.endsWith("\u0629");
  if (feminine) token = `${token.slice(0, -1)}\u0647`;

  // The definite article, when a stem is left behind it.
  if (token.length > 3 && token.startsWith("\u0627\u0644")) token = token.slice(2);

  if (!feminine) {
    for (const { suffix, minRawLength } of SUFFIXES) {
      if (!token.endsWith(suffix)) continue;
      if (source.length < minRawLength) continue;
      const cut = token.slice(0, -suffix.length);
      if (cut.length < MIN_STEM) continue;
      token = cut;
      break;
    }
  }

  if (token.length < MIN_STEM) return { raw: source, stem: null, failed: "too_short" };
  // The guards above make a collapse to less than a word impossible; if one ever happens it is a bug in
  // this function, not a fact about the token, so the token keeps its reduced form rather than being
  // reported as unnormalisable.
  return { raw: source, stem: token, failed: null };
}

export interface NormalizedText {
  /** The text with every token that could be reduced replaced by its stem. */
  text: string;
  /** Every token, in order, with what happened to it. */
  tokens: NormalizedToken[];
  /** The tokens that could not be reduced, kept in the text exactly as they arrived. */
  failed: NormalizedToken[];
}

/**
 * A whole message, normalised token by token.
 *
 * A token that cannot be reduced is kept verbatim in `text` and named in `failed`. It is never dropped
 * and never replaced by a guess: an English word or a number has to keep matching an English pattern.
 */
export function normalizeArabicText(text: string): NormalizedText {
  const source = String(text ?? "");
  if (!source.trim()) return { text: source, tokens: [], failed: [] };
  const tokens: NormalizedToken[] = [];
  const rebuilt = source.replace(/[^\s]+/gu, (token) => {
    const normalized = normalizeToken(token);
    tokens.push(normalized);
    return normalized.stem ?? token;
  });
  return { text: rebuilt, tokens, failed: tokens.filter((token) => token.failed !== null) };
}

/**
 * Does this list match the message, in the form it was written or in the normalised form?
 *
 * Both, on purpose: the raw test keeps a list that has not been migrated working exactly as it was, and
 * the normalised test is what makes «السيرة الذاتية» reach a list that says «سيره ذاتيه». Trying both
 * can only add a match, never remove one.
 */
export function matchesArabic(pattern: RegExp, rawText: string, normalizedText?: string): boolean {
  const raw = String(rawText ?? "");
  if (!raw.trim()) return false;
  if (pattern.test(raw)) return true;
  const normalized = normalizedText ?? normalizeArabicText(raw).text;
  return normalized !== raw && pattern.test(normalized);
}

/**
 * Is this list word already written in the form the normaliser produces?
 *
 * Used by the list test: a word that is not in normalised form can only ever match the raw text, so it
 * silently misses every sentence where the person wrote the article or the possessive. Failing here is
 * the point - a list that is half-migrated is a list nobody can reason about.
 */
export function isNormalizedWord(word: string): boolean {
  const token = normalizeToken(word);
  return token.stem !== null && token.stem === String(word ?? "").trim();
}
