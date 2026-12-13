import { StyleSheet, type StyleProp, type TextStyle } from "react-native";
import { PremiumText as Text } from "../../components/ui/PremiumText";

/**
 * One rule for every string that mixes Arabic with a Latin word or an English sentence.
 *
 * A Latin string inside an RTL container is not just "displayed RTL": its trailing question mark
 * belongs to the paragraph, so "Where is the key?" renders as "?Where is the key" - in a table cell
 * and in a practice button alike. The fix is the same in both places and it is per string, not per
 * screen: a string with no Arabic letter is laid out LTR and keeps its own punctuation; a string
 * that is Arabic (or Arabic with Latin inside it) is laid out RTL, and every Latin run inside it is
 * isolated so the sentence's own full stop stays at the sentence's own end.
 */
const ARABIC_LETTER = /[\u0600-\u06FF]/;
const LRI = "\u2066";
const PDI = "\u2069";
const LATIN_RUN = /[A-Za-z][A-Za-z0-9 '’\-/&.]*[A-Za-z0-9]|[A-Za-z]/g;

export function hasArabic(value: string): boolean {
  return ARABIC_LETTER.test(value);
}

/** Wraps each Latin run in an isolate. Only for strings whose own direction is RTL. */
export function mixed(value: string): string {
  if (!value) return value;
  return value.replace(LATIN_RUN, (run) => `${LRI}${run}${PDI}`);
}

type Props = {
  value: string | null | undefined;
  isArabic: boolean;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  align?: "start" | "left" | "center" | "right";
};

/** A string that renders the way it is written, wherever it is placed. */
export function BiText({ value, isArabic, style, numberOfLines, align }: Props) {
  const body = typeof value === "string" ? value : "";
  const rtl = hasArabic(body);
  const textAlign = align === "center" || align === "left" || align === "right"
    ? align
    : rtl
      ? "right"
      : "left";
  return (
    <Text
      numberOfLines={numberOfLines}
      style={[styles.base, style, { writingDirection: rtl ? "rtl" : "ltr", textAlign }]}
    >
      {rtl && isArabic ? mixed(body) : body}
    </Text>
  );
}

const styles = StyleSheet.create({
  base: { includeFontPadding: false },
});
