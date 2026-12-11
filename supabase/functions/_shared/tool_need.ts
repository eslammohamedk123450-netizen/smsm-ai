// Does this message need the tool loop?
//
// The chat is the only surface, so the router decides per message whether a
// request is a question it can answer directly or work that needs a skill, a
// file, a connector or more than one step. This module is that decision, kept
// pure and cheap: no model call, no network, so a greeting still costs exactly
// what it costs today.
//
// It errs towards the direct path on purpose. A wrong "needs tools" answer
// spends a tool-loop call the person pays for; a wrong "direct" answer only
// means the agent answers in words and the person can say "اعمل" to push it.
// So the rules below require a concrete signal: a vault term, a file word, or
// an explicit action verb. Vague enthusiasm ("ممكن تعمل حاجة؟") stays direct.

const VAULT_TERMS = /(خزنة|خزنتي|خزنة\s*الأسرار|سر\b|أسرار|مفتاح\s*(api|واجهة)?|vault|secret|api[_\s-]?key)/iu;
const FILE_TERMS = /(ملف|مستند|docx|pdf|word|excel|xlsx|pptx|powerpoint|csv|تقرير|عرض\s*تقديمي|report)/iu;
// A pasted link is work: plain chat has no tool that can open it, so a link answered there is
// always a refusal ("I cannot open external links") for something the platform can actually read.
const LINK_TERMS = /https?:\/\/[^\s<>"')\]]+/iu;
// Mail is work even when the sentence has no action verb: "لخص لي آخر خمس إيميلات" asks for the
// contents of a mailbox, and prose cannot read one. Without this the router either sends no tool
// list at all, or sends one and lets a made-up summary stand, because the guard below only fires
// when this function says the turn needed work.
const MAIL_TERMS = /(إيميل|ايميل|إيميلات|ايميلات|بريد|بريدي|إنبوكس|انبوكس|inbox|مرفقات|مرفق|مسودة|مسودات)/iu;
const ACTION_VERBS = /(اعمل|أعمل|اعملي|اعملولي|نفّذ|نفذ|جهّز|جهز|حضّر|حضر|سوّي|سوي|أنشئ|انشئ|أنشأ|صمم|ولّد|ولد|توليد|انتج|أنتج|ركّب|برمج|اكتب\s*لي|طلع\s*لي|هات\s*لي|ابعت\s*لي|create|make|generate|build|draft|prepare|design|produce)/iu;
/** True when the message asks for work a skill, a file or a connector has to do. */
export function needsToolWork(message: string): boolean {
  const text = typeof message === "string" ? message.trim() : "";
  if (!text) return false;
  if (VAULT_TERMS.test(text)) return true;
  if (FILE_TERMS.test(text)) return true;
  if (LINK_TERMS.test(text)) return true;
  if (MAIL_TERMS.test(text)) return true;
  return ACTION_VERBS.test(text);
}

/**
 * A turn that needed a tool and completed without running one did not do the job.
 *
 * The loop reports "completed" when it has an answer, and a model that skipped the work can still
 * produce a friendly sentence. That sentence must never stand as a result, so the router asks this
 * before it shows anything: completed, tool work was required, and no tool step finished.
 */
export function shouldRefuseNoToolCompletion(input: {
  status: string;
  toolStepsCompleted: number;
  toolWorkRequired: boolean;
}): boolean {
  return input.status === "completed" && input.toolWorkRequired && input.toolStepsCompleted === 0;
}

/** What the person reads when that happens: no claim, no apology theatre, and a way forward. */
export const NO_TOOL_WORDS =
  "مش هأقول إني عملت حاجة وأنا ما نفّذتش ولا أداة. الطلب ده محتاج أداة، والأدوات المتاحة ما نفّذتش أي خطوة عليه دلوقتي. جرب تبعته تاني، أو قول لي لو تحب نعمله بطريقة تانية.";
