/**
 * What she may say about GitHub access, and only from a read that actually happened.
 *
 * On 14 Dec she told him «معاكش صلاحية للقراءة على ريبو suly-plus» while GitHub's own accepted
 * permissions header said contents=read and a real read of the repository returned 200. The
 * per-repository field she trusted was the thing that lied, and the sentence sent him to a settings
 * page that had nothing to fix.
 *
 * The rule this module enforces: a permission claim needs an attempt behind it.
 * - A read that succeeded is access, whatever any field says.
 * - A read that was refused by the provider is a real refusal, and it names what the provider said.
 * - A read that could not be attempted is untested. Untested is not "no access", and it is never
 *   turned into homework for him.
 */

export type GitHubAccessOutcome =
  | { kind: "read_succeeded"; repository: string }
  | { kind: "read_refused"; repository: string; reason: string }
  | { kind: "not_attempted"; repository: string; why: string }
  | { kind: "not_in_installation"; repository: string; covered: readonly string[] };

/** The sentence he reads, built from what actually happened. */
export function githubAccessAnswer(outcome: GitHubAccessOutcome): string {
  switch (outcome.kind) {
    case "read_succeeded":
      return `أيوه، أقدر أقرا ${outcome.repository} - لسه قارية دلوقتي وفيه محتوى ظاهر.`;
    case "read_refused":
      return `جربت أقرا ${outcome.repository} وجيث هاب رفض: ${outcome.reason}. مش هخمّن السبب - ده اللي رجع من عندهم.`;
    case "not_attempted":
      return `لسه ما جربتش أقرا ${outcome.repository}، فمش هقول عندي صلاحية ولا لأ. تحب أجرب دلوقتي؟`;
    case "not_in_installation": {
      const covered = outcome.covered.length > 0
        ? `الريبوهات الموصولة دلوقتي: ${outcome.covered.join("، ")}.`
        : "ومفيش أي ريبو موصول دلوقتي.";
      return `${outcome.repository} مش ضمن الريبوهات اللي التطبيق موصلها. ${covered} تحب أضيفه؟`;
    }
  }
}

/**
 * The sentence that must never be said again: a permission verdict with no attempt behind it.
 *
 * Used by the caller to refuse a composed sentence that claims access or its absence without one of
 * the four outcomes above. `attempted` is what the caller knows, not what the sentence says.
 */
export function claimsUntestedPermission(sentence: string, attempted: boolean): boolean {
  if (attempted) return false;
  return /(معاكش صلاحية|مش معاك صلاحية|مفيش صلاحية|عندك صلاحية|عندي صلاحية|الصلاحية مش موجودة)/u.test(sentence);
}
