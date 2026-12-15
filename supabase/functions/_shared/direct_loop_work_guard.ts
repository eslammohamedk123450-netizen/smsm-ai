// The end-of-turn guard the router has had and the direct path has not.
//
// Measured on the direct path at the build of 15 Dec 23:55, with task.create genuinely on her tool
// surface: «أنا مش هتقدر أذكرك بعد عشر دقايق، لأني مفيش عندي مؤقت أو تنبيهات بتشتغل في الخلفية», and
// no row written. The tool was there, she did not call it, and she declared an incapability she does
// not have. The persona carried a rule against exactly that sentence and it did not stop her,
// because on this path the rules are held by the prompt alone with nothing reading the answer.
//
// So this is the same decision the router makes, with one difference that is the owner's: a turn
// that had the tool on its surface gets exactly one nudge naming the tool, because a nudge can work
// when the capability exists and that is the case he actually feels. A turn with no tool on the
// surface is refused with the honest sentence, because a second turn cannot produce a tool that does
// not exist. The count of nudges is returned so the lane can see whether the nudge is doing the work
// or hiding a wrong surface - if it fires often, the surface or the instruction is wrong.
import { needsToolWork } from "./tool_need.ts";

/**
 * What he reads when the work was asked for and could not be done here.
 *
 * Deliberately not a retry question. The floors work in the same deploy deletes «تحب أجرّبه تاني؟»
 * from every floor, for the reason this whole night was about: a retry offered after a failure a
 * retry cannot fix is a promise nobody keeps, and this is exactly that case - no tool on the surface
 * means a second turn cannot produce one. So the sentence states the fact, refuses the false claim,
 * and offers the nearest thing she can actually do. If there is nothing, it stops there.
 */
export const NO_WORK_SENTENCE =
  "فهمت طلبك، وما نفّذتوش، ومش هقول إني عملته. اللي أقدر أعمله دلوقتي: أقولك إيه الخطوات اللي محتاجة تتعمل.";


export type WorkGuardVerdict =
  | { kind: "answer" }
  | { kind: "nudge"; tool: string; trigger: string; job: string; message: string }
  | { kind: "refuse"; sentence: string };

/**
 * The tool that does this job, when the words name one and the surface has it.
 *
 * Deliberately a short list of jobs rather than a copy of `tool_need.ts`'s term tables: this only has
 * to pick a name for the nudge. A wrong pick is recoverable (the model reads the tool list in the
 * same prompt and the nudge tells it to say so if the tool is not the one), a missing pick is not, so
 * the fallback is the honest sentence rather than a general "try a tool".
 */
const JOB_TOOLS: ReadonlyArray<readonly [string, RegExp, string]> = [
  ["memory", /(فاكر|افتكر|احفظ|سجّل|سجل|ذاكرة|متنساش|ماتنساش|remember\s+that)/iu, "memory.save"],
  ["reminder", /(فكّرني|فكرني|ذكرني|ذكّرني|تذكير|تنبيه|مؤقت|بعد\s+\S+\s*(دقيق|دقايق|ساعة|ساعات|يوم|أيام)|remind|reminder|timer)/iu, "task.create"],
  ["search", /(ابحث|دور\s*لي|هات\s*لي\s*معلومة|الجو|الطقس|سعر|أسعار|اخبار|أخبار|مين\s+الفايز|search|weather|price)/iu, "web.search"],
  ["document", /(الملف|المستند|pdf|الورق|الفاتورة|العقد|اقرا|اقرأ|read\s+the\s+file)/iu, "document.read"],
  ["delivery", /(ابعتلي|وصّلي|سلّمي|توصيل|جيبلي\s+الملف|deliver)/iu, "work.open"],
];

/**
 * The tool to name in a nudge, with the word that picked it.
 *
 * The word is returned because the net is deliberately wide: «سعر» and «الجو» are ordinary words in
 * ordinary chat, so this version will sometimes nudge a turn that asked for no work at all. That is
 * the cheaper mistake tonight - the alternative is her claiming a capability she has - but a wide net
 * that is counted is a net that can be tightened, and a wide net that is not counted becomes the
 * mechanism. So every nudge records the word that fired it, and the count per word is what narrows
 * this list. Nothing here should be tuned by feel; tune it by that count.
 */
export function suggestedToolMatch(
  text: string,
  surface: readonly string[],
): { tool: string; trigger: string; job: string } | null {
  const source = String(text ?? "");
  for (const [job, pattern, tool] of JOB_TOOLS) {
    const match = source.match(pattern);
    if (match && surface.includes(tool)) return { tool, trigger: match[0], job };
  }
  return null;
}

/** The tool to name in a nudge, or null when the words do not point at one on the surface. */
export function suggestedToolFor(text: string, surface: readonly string[]): string | null {
  return suggestedToolMatch(text, surface)?.tool ?? null;
}

/** The one nudge a turn may get: the tool by name, and what to do if it is the wrong one. */
export function nudgeMessage(tool: string): string {
  return `الأداة «${tool}» موجودة عندك في الدور ده ومستخدمتيهاش. ناديها دلوقتي في بلوك tool بالشكل اللي فوق، وبعدين ردّي على أساس نتيجتها. `
    + `ولو هي مش اللي تعمل الشغل اللي اتطلب، قولي بصراحة إنك ما نفّذتيش، ومتقوليش إن الحاجة مش موجودة عندك أو مش قادرة عليها.`;
}

/**
 * What to do with a turn that answered.
 *
 * `status` is the loop's own word for how the turn ended, mapped here to the router's "completed":
 * an answered turn that did the work, an answered turn that did not, and a turn that stopped on a
 * budget or failed are three different things and only the second is this guard's.
 */
export function directPathWorkGuard(input: {
  userText: string;
  surface: readonly string[];
  stopped: string;
  steps: ReadonlyArray<{ status: string; tool?: string }>;
  /**
   * True when this turn has already spent its nudge. The answer after a nudge that did not work is
   * the honest sentence, not her claim: a second nudge is an argument at his expense, and her
   * sentence about a capability she has is the one thing that must not ship.
   */
  nudged?: boolean;
}): WorkGuardVerdict {
  // The guard's own rows are bookkeeping, not work: a nudge recorded as an ok step would make the
  // next pass of this same guard believe the work was done.
  const work = input.steps.filter((step) => !String(step.tool ?? "").startsWith("work_guard."));
  const completed = work.filter((step) => step.status === "ok").length;
  const failed = work.filter((step) => step.status === "failed").length;
  // The decision, in the open rather than through a helper: a completed turn, work asked for by the
  // words, nothing completed, and nothing that ran and failed. A failed step is not a missing step -
  // the model saw the failure and its answer is its own account of what happened.
  const required = needsToolWork(input.userText);
  const answered = input.stopped === "answered";
  if (!answered || !required || completed > 0 || failed > 0) return { kind: "answer" };
  const match = input.nudged ? null : suggestedToolMatch(input.userText, input.surface);
  if (match) return { kind: "nudge", tool: match.tool, trigger: match.trigger, job: match.job, message: nudgeMessage(match.tool) };
  return { kind: "refuse", sentence: NO_WORK_SENTENCE };
}
