// A reply that talks to the assistant is not a reply.
//
// Measured 17 Dec on a bench account: the answer to «خد الملف ده ولخصه» ended with
// «متقوليش إنك مش قادرة، قولي إنك مش قادرة تفتحيه دلوقتي، واعرضي إنه يكتبلك التفاصيل.» The person read
// our instructions. The line was the model's own output - it is in no file and in no memory row, and the
// same turn six minutes earlier on the same version did not carry it - which is exactly why a guard has
// to look at the shape of the sentence and not at a list of known strings.
//
// The shape: a feminine second-person imperative addressed at the speaker herself (متقوليش، قولي،
// اعرضي، خاطبيه، ردّي...). A reply to a person has no reason to use it. The sentence goes; the rest of
// the reply stays. When the sentence is the whole reply, the caller's empty-answer path takes over.

export interface InstructionEcho {
  text: string;
  removed: string[];
}

// The forms that can only be addressed at the speaker herself. «قولّي» with its shadda is the person
// being told to speak and stays: a reply that offers «قولّي لو تحب» is talking to him, not to itself.
const IMPERATIVE = /(?:^|[\s،.:؛!؟])(?:متقوليش|متقولوش|قولي إنك|قولي إن|قوليلي|اعرضي|اعملي|متعمليش|خاطبي|ردّي|اسكتي|اكتبي|متكتبيش|متنسيش|جوابك يكون|ردك يكون)/u;
/** Splits into sentences, keeping the punctuation with the sentence it closes. */
function sentences(text: string): string[] {
  return String(text ?? "").match(/[^.!?؟\n]+[.!?؟]?|\n/gu) ?? [];
}

export function stripInstructionEchoes(text: string): InstructionEcho {
  const source = String(text ?? "");
  if (!source.trim()) return { text: source, removed: [] };
  const removed: string[] = [];
  const kept: string[] = [];
  for (const sentence of sentences(source)) {
    // A greeting or a question from her to him uses the same pronouns; the marker is the imperative
    // itself, and it is what a reply to a person never needs.
    if (IMPERATIVE.test(sentence)) {
      removed.push(sentence.trim());
      continue;
    }
    kept.push(sentence);
  }
  if (removed.length === 0) return { text: source, removed };
  const cleaned = kept.join("").replace(/\n{3,}/gu, "\n\n").trim();
  return { text: cleaned, removed };
}
