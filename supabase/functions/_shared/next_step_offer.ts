// One next step, when there is one.
//
// On 13 Dec he asked which repository she could see, she named it, he asked whether she had access, she
// said yes - and stopped. He then asked whether she could be smarter: carry the next step herself. The
// rule that answers him is narrow on purpose: one concrete offer, in her own words, tied to what she just
// found, only when a real next action exists, never two turns in a row, never something that spends or
// sends, and never acted on until he says yes.

/** Words that begin an offer to do something next, in Egyptian Arabic and English. */
// No \b after an Arabic alternative: \b is defined on ASCII word characters, so «تحب» followed by a
// space has no boundary there and nothing matched. A lookahead for a separator is what was meant.
const OFFER_START = /^(?:تحب|تحبّ|عايز|عاوز|أفتحلك|أفتح|أشوفلك|أشوف|أجهزلك|أجهز|أعملك|أعمل|أجيبلك|أجيب|أراجعلك|أراجع|أقرألك|أقرأ|ألخصلك|ألخص|أبعتلك|أوريك|وريك|أجربلك|أجرب|أكمل|أكملّ|shall i|want me to|would you like me to|i can)(?=\s|$)/iu;

/** A question that offers to do something, as opposed to one that asks him for information. */
export function looksLikeOffer(line: string): boolean {
  const clean = String(line ?? "").trim().replace(/^[-•*]\s*/u, "");
  if (!clean.endsWith("؟") && !clean.endsWith("?")) return false;
  return OFFER_START.test(clean);
}

/** The last sentence of a reply that carries something, or the whole reply when it is one line. */
export function lastOfferLine(text: string): string | null {
  const lines = String(text ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (looksLikeOffer(lines[index])) return lines[index];
    // Only the tail is a candidate: an offer buried mid-answer is not the closing step.
    if (index < lines.length - 2) break;
  }
  return null;
}

/**
 * Never two offers in a row.
 *
 * If the previous reply already closed with an offer he did not take up, this one does not repeat the
 * shape: the answer stands and the trailing offer comes off. Nothing else about the reply changes.
 */
export function dropRepeatedOffer(content: string, previousReply: string | null | undefined): string {
  if (!content) return content;
  if (!lastOfferLine(previousReply ?? "")) return content;
  const lines = content.split("\n");
  let removed = false;
  while (lines.length > 0) {
    const last = lines[lines.length - 1].trim();
    if (!last) { lines.pop(); continue; }
    if (!looksLikeOffer(last)) break;
    lines.pop();
    removed = true;
  }
  return removed ? lines.join("\n").trimEnd() : content;
}
