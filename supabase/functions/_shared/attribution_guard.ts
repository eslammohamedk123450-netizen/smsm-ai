/**
 * What he said, and what she may say he said.
 *
 * A reply may attribute something to the person - «قلتلي»، «إنت قلت»، «زي ما اتفقنا»، «حسب كلامك» -
 * only when his own messages in this conversation actually carry it. When they do not, the sentence
 * that attributes it is removed before the reply leaves. This is not a style rule: a person who is
 * told he said something he did not say cannot tell which of her other sentences were invented too.
 *
 * The check is deliberately narrow. It looks only at sentences that carry an attribution phrase, and
 * it keeps a sentence when any of its content words appears in what he actually wrote. Everything
 * else is untouched, so an ordinary answer is never rewritten by this guard.
 */

/** The phrases that put words in his mouth. Matched without word boundaries: Arabic has none. */
const ATTRIBUTION_PHRASES = [
  "قلتلي",
  "قلت لي",
  "إنت قلت",
  "انت قلت",
  "أنت قلت",
  "زي ما اتفقنا",
  "زى ما اتفقنا",
  "حسب كلامك",
  "على حسب كلامك",
  "زي ما قلت",
  "زى ما قلت",
  "كما ذكرت",
  "كما قلت",
];

/** Words that carry no meaning on their own, so they never count as proof that he said something. */
const FILLER = new Set([
  "إن", "ان", "أن", "انا", "أنا", "هو", "هي", "ده", "دي", "على", "في", "من", "عن", "مع", "إنك",
  "انك", "أنك", "كان", "كانت", "قبل", "كده", "بس", "كل", "شيء", "حاجة", "اللي", "التي", "الذي",
  "قلت", "قلتلي", "اتفقنا", "كلامك", "حسب", "زي", "زى", "ما", "كما", "ذكرت", "إنت", "انت", "أنت",
]);

function contentWords(text: string): string[] {
  return text
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word.length >= 3 && !FILLER.has(word));
}


/**
 * Whether his words carry the substance of what the sentence attributes to him.
 *
 * Sharing a word is not enough: he wrote «انا حدتلك صلاحيه مستودع اسمه سولي بلس» and she answered
 * «وكنت قلتلي قبل كده إن عندي صلاحية على مستودع سولي بلس» - same nouns, opposite claim. So the test
 * is a run of four consecutive content words that appears in his own words. A claim he really made
 * can be shown that way; a claim she invented cannot, however many nouns it shares with his message.
 */
function carriesHisWords(sentenceWords: string[], hisWords: string[]): boolean {
  if (sentenceWords.length < 4 || hisWords.length < 4) return false;
  for (let i = 0; i + 4 <= sentenceWords.length; i += 1) {
    const window = sentenceWords.slice(i, i + 4).join(" ");
    for (let j = 0; j + 4 <= hisWords.length; j += 1) {
      if (hisWords.slice(j, j + 4).join(" ") === window) return true;
    }
  }
  return false;
}

/** The attribution phrases he used himself in this conversation. */
function phrasesHeUsed(hisWords: string): string[] {
  return ATTRIBUTION_PHRASES.filter((phrase) => hisWords.includes(phrase));
}

/** Whether the sentence and his words share enough substance to be about the same thing. */
function sharesSubstance(sentenceWords: string[], hisWords: string[]): boolean {
  let shared = 0;
  for (const word of sentenceWords) if (hisWords.includes(word)) shared += 1;
  return shared >= 2;
}

/** Split into sentences, keeping the separators so the reply's own formatting survives. */
function sentences(text: string): string[] {
  return text.split(/(?<=[.!؟?\n])\s+/u).filter((part) => part.length > 0);
}

/**
 * Remove every sentence that attributes a statement to him when his own words do not support it.
 *
 * `hisWords` is what he actually wrote in this conversation, joined. An empty `hisWords` means
 * nothing can be attributed to him, which is the correct reading of a conversation that has no
 * history yet.
 */
export function stripUnsupportedAttribution(text: string, hisWords: string): string {
  if (!text) return text;
  const said = contentWords(hisWords);
  if (said.length === 0) {
    const withoutClaims = sentences(text).filter((sentence) => !ATTRIBUTION_PHRASES.some((phrase) => sentence.includes(phrase)));
    return withoutClaims.join(" ").trim();
  }
  const kept: string[] = [];
  for (const sentence of sentences(text)) {
    const attributes = ATTRIBUTION_PHRASES.some((phrase) => sentence.includes(phrase));
    if (!attributes) {
      kept.push(sentence);
      continue;
    }
    if (carriesHisWords(contentWords(sentence), said)) {
      kept.push(sentence);
      continue;
    }
    // He raised it himself. «إنت قلت لي «البحث اترفض في اللفة دي»، وده مش صح.» is a person correcting
    // her, and her answer repeats the sentence he wrote to say what actually happened. The guard used
    // to remove that sentence - the only one in the reply - because it carried an attribution phrase
    // and not four of his words in a row, and the person who caught the invention got an empty reply
    // and then an apology for a turn where nothing had been attempted. An echo of his own sentence is
    // not an invention, so it stays; a new claim wearing the same shape does not, which is why the
    // words have to overlap as well as the phrase.
    if (phrasesHeUsed(hisWords).some((phrase) => sentence.includes(phrase)) && sharesSubstance(contentWords(sentence), said)) {
      kept.push(sentence);
    }
  }
  // An empty result is a real outcome: the caller sends its own neutral sentence rather than a claim
  // about him. Returning the original text here would put the invented claim straight back.
  return kept.join(" ").trim();
}

/** True when the reply still attributes something to him after the guard ran. */
export function attributesToPerson(text: string): boolean {
  return ATTRIBUTION_PHRASES.some((phrase) => text.includes(phrase));
}
