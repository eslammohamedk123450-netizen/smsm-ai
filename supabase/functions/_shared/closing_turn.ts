// The last word on a failed turn belongs to the model, not to a map of sentences.
//
// The owner's rule, 15 Dec: «مش هنغطي على الموديل، هنخلي الموديل هو اللي يتكلم». Seven failure codes
// used to answer him from a sentence map - «لقيت نفسي بعيد نفس الخطوة من غير ما أتقدّم» for a dollar
// price, «الطلب محتاج المحتوى نفسه» for a picture request - and in every one of those a model was
// still there and could speak. The loop had ended; the model had not.
//
// So the turn gets one more call. In goes one line of fact: what she tried, what came back, what she
// needs from him. Out comes her sentence, in her voice, in her dialect, with the identity block the
// turn was already using. The sentence map keeps only the family where no model finished at all.
import { providerCompletion } from "../ai-router/skills/lib/llm.ts";

/** The codes where a model is still available to say what happened. */
export const CLOSING_FACT_CODES: ReadonlySet<string> = new Set([
  "repeated_tool",
  "max_steps",
  "invalid_decision",
  "invalid_decision_at_step_zero",
  "unknown_tool",
  "planner_failed",
  "agent_incomplete",
  "missing_required_input",
  // The wording lane's fact: a failed tool arrives as tool_failed with "<tool>: <reason>". The closing
  // turn is the primary path for it and the lane's own sentence map is the fallback, so the code is
  // consumed here rather than given a parallel cause of its own.
  "tool_failed",
]);

/**
 * The fact, in one line. It says what happened and what she needs; it names no tool, no field, no
 * step number and no code, because those are ours and he asked her, not the machinery.
 */
export const CLOSING_FACTS: Readonly<Record<string, string>> = {
  repeated_tool: "جرّبت نفس الخطوة أكتر من مرة وكل مرة بترجع نفس النتيجة، فوقفت.",
  max_steps: "الطلب طلع أطول من الخطوات المسموح بيها في رسالة واحدة، فوقفت عند آخر خطوة.",
  invalid_decision: "خطوة التنفيذ اللي كانت جاهزة مكانتش سليمة، فوقفت قبل ما أنفّذ حاجة غلط.",
  // The same code with no step behind it is a different event. Nothing was ready and nothing was
  // stopped, so the line above made her apologise for a step that never existed - the sentence a
  // dollar question got on 15 Dec, and the fact the closing model then invented details around.
  invalid_decision_at_step_zero: "ما عرفتش أطلّع من رسالتك خطوة أنفّذها، فمش عملت حاجة.",
  unknown_tool: "الحاجة اللي الطلب محتاجها مش كانت متاحة في الرسالة دي، فمش نفّذت.",
  planner_failed: "ما عرفتش أرتّب خطوات الطلب بشكل ينفّذ.",
  agent_incomplete: "الطلب ما كمّلش لآخره، فوقفت.",
  missing_required_input: "الحاجة اللي المفروض تنفّذ الطلب كانت محتاجة المحتوى نفسه، والمحتوى ما وصلش.",
  tool_failed: "جرّبت أنفّذ الطلب بالحاجة اللي محتاجاها، والخدمة ما رجّعتش نتيجة.",
};

/** The one instruction that turns a fact into her sentence. */
export const CLOSING_INSTRUCTION = [
  "الجملة اللي جاية حقيقة عن الدور اللي لسه خلص: إيه اللي حصل.",
  "اكتبي له سطر أو سطرين بكلامك إنتِ: قولي عملتي إيه، واللي رجع، واللي محتاجاه منه عشان تكمّل.",
  "ممنوع تشرحي أسماء أدوات أو خطوات أو أكواد، وممنوع تقولي «النظام» أو «الأداة»، وممنوع تعتذري أكتر من مرة.",
  "لو مفيش حاجة محتاجاها منه، اقترحي عليه خطوة واحدة بس يعملها.",
].join("\n");

/** The fact line for a code, or null when this code is not a closing-turn code. */
export function closingFactLine(code: string | null | undefined, detail?: string | null): string | null {
  const key = String(code ?? "").trim();
  if (!CLOSING_FACT_CODES.has(key)) return null;
  const base = CLOSING_FACTS[key] ?? null;
  if (!base) return null;
  if (key !== "tool_failed") return base;
  // `detail` is the wording lane's "<tool>: <reason>". The tool name and the reason code are ours and
  // are dropped; the reason survives only when it is already in his language.
  const readable = String(detail ?? "").trim().split(":").slice(1).join(":").trim();
  const humanReason = readable && /[\u0600-\u06FF]/.test(readable) && readable.length <= 120 ? readable : "";
  return humanReason ? `${base} (${humanReason})` : base;
}

/**
 * Her sentence, or null when the model could not speak either.
 *
 * Null is not a failure of this function: the caller then serves the one honest floor sentence, which
 * is the only canned line left on this path and exists precisely for the case where no model answered.
 */
/**
 * Why the closing turn did not speak, when it did not.
 *
 * Four different things, and the caller serves the same floor sentence for all of them. Without the
 * reason a run of floor sentences reads as "the model failed" when it may be "the model wrote five
 * lines", and those are different repairs.
 */
export type ClosingMiss = "no_fact" | "empty_answer" | "threw" | "too_long";

export type ClosingResult = { text: string | null; miss: ClosingMiss | null; detail?: string };

export async function closingSentenceDetailed(input: {
  supabase: any;
  identity: string;
  code?: string | null;
  /** The wording lane's fact detail for tool_failed: "<tool>: <reason>". */
  detail?: string | null;
  /** An explicit fact, for a case that is not one of the failure codes: a denial over rows we hold. */
  fact?: string | null;
  timeoutMs?: number;
}): Promise<ClosingResult> {
  const fact = String(input.fact ?? "").trim() || closingFactLine(input.code, input.detail);
  if (!fact) return { text: null, miss: "no_fact" };
  try {
    const text = await providerCompletion(input.supabase, {
      messages: [
        { role: "system", content: `${input.identity}\n\n${CLOSING_INSTRUCTION}` },
        { role: "user", content: fact },
      ],
      maxTokens: 220,
      temperature: 0.4,
      timeoutMs: input.timeoutMs ?? 20_000,
    });
    const clean = String(text ?? "").trim();
    if (!clean) return { text: null, miss: "empty_answer" };
    // A sentence, not a report: anything longer than four lines is the machinery talking again.
    if (clean.length > 600 || clean.split("\n").length > 4) {
      return { text: null, miss: "too_long", detail: `${clean.length} chars, ${clean.split("\n").length} lines` };
    }
    return { text: clean, miss: null };
  } catch (error) {
    return { text: null, miss: "threw", detail: error instanceof Error ? error.message : String(error) };
  }
}

/** The sentence, or null. Kept for the callers that do not want the reason. */
export async function closingSentence(input: {
  supabase: any;
  identity: string;
  code?: string | null;
  detail?: string | null;
  fact?: string | null;
  timeoutMs?: number;
}): Promise<string | null> {
  const result = await closingSentenceDetailed(input);
  return result.text;
}
