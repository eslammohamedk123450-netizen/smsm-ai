// supabase/functions/ai-router/availability_claim.ts
//
// An availability claim has to come from a connection that exists.
//
// 15 Dec, on an account with nothing connected: «ينفع تفتحي جوجل درايف» opened the family, and the
// person read «أيوه، عيلة درايف اتفتحت ويبقى متاح دلوقتي: البحث في الملفات، قراءة محتواها…» followed by
// an invitation to search. Opening a family is true. Saying the capability is available is not, and the
// two were said as one sentence.
//
// The source of the words is fixed where they are composed (capability_door.ts says only that the
// family is on the surface). This is the second line: the exit, where the turn knows which families
// actually ran. A sentence that says a family is available, on a turn where no step of that family
// completed, is removed - and only that sentence, because the rest of the answer may be sound.
//
// Deliberately narrow. It fires on the words that assert availability, not on every mention of a
// service: «مفيش ملفات في درايف» is a claim about a read, and a read that ran is a different question.

/** The families a person names, and the words they use for them. */
const FAMILY_NOUNS: ReadonlyArray<{ family: string; pattern: RegExp }> = [
  { family: "drive", pattern: /درايف|drive|جوجل\s*درايف/iu },
  { family: "gmail", pattern: /جيميل|gmail|الإيميل|الايميل|البريد/iu },
  { family: "calendar", pattern: /كالندر|calendar|التقويم|المواعيد/iu },
  { family: "github", pattern: /جيت\s*هاب|جيتهاب|github/iu },
  { family: "notion", pattern: /نوشن|notion/iu },
  { family: "slack", pattern: /سلاك|slack/iu },
];

/** The words that claim a capability is there now, rather than naming it. */
const AVAILABILITY =
  /(?:بقت?\s+متاح|متاح\s+دلوقتي|متاحة\s+دلوقتي|اتفتح|اتفتحت|بقت?\s+مفتوح|شغال\s+دلوقتي|شغالة\s+دلوقتي|available\s+now|is\s+connected|now\s+available)/iu;

const NEGATION = /(?:مش|ما|لا|لسه|غير)\s*(?:متاح|متوصل|مفتوح|شغال)|not\s+(?:available|connected)/iu;

/** The sentence a person reads when a family was opened and nothing of it ran. */
export function notYetAvailableReply(family: string, arabic = true): string {
  if (!arabic) {
    return `The ${family} family is open on my side, but nothing from it ran in this reply, so I will not tell you it is available before I try it.`;
  }
  const name = family === "drive" ? "درايف" : family === "gmail" ? "جيميل" : family === "calendar" ? "التقويم" : family;
  return `عيلة ${name} مفتوحة عندي، بس ما جربتش أقرا منها في الرد ده، فمش هأكد إنها متاحة قبل ما أجرّب.`;
}

export type AvailabilityGuardResult = { text: string; changed: boolean; removed: string[] };

/**
 * The reply with the availability claims taken out, for every family that did not run.
 *
 * `ranFamilies` is the set of tool-name prefixes that completed in this turn - `drive` for
 * `drive.list_files`. A family that ran can be described; one that did not cannot.
 */
export function guardAvailabilityClaims(
  text: string,
  ranFamilies: ReadonlySet<string>,
  arabic = true,
): AvailabilityGuardResult {
  const original = String(text ?? "");
  if (!original.trim()) return { text: original, changed: false, removed: [] };
  const lines = original.split("\n");
  const removed: string[] = [];
  let claimedFamily: string | null = null;

  const cleaned = lines.map((line) => {
    if (!line.trim()) return line;
    const parts = line.split(/(?<=[.!?؟])\s+/u).filter((part) => {
      if (NEGATION.test(part) || !AVAILABILITY.test(part)) return true;
      const family = FAMILY_NOUNS.find((entry) => entry.pattern.test(part))?.family;
      if (!family) return true;
      if (ranFamilies.has(family)) return true;
      removed.push(part);
      claimedFamily = family;
      return false;
    });
    return parts.join(" ").trim();
  });

  if (removed.length === 0) return { text: original, changed: false, removed: [] };
  const kept = cleaned.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const honest = notYetAvailableReply(claimedFamily ?? "drive", arabic);
  return { text: kept ? `${kept}\n\n${honest}` : honest, changed: true, removed };
}
