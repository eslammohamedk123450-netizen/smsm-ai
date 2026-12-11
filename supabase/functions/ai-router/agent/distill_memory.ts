/**
 * Turning one message into one durable fact.
 *
 * The raw sentence is not a memory. "ايوه تمام انا موافق على كده" passes the only
 * gate the store has (20 characters) and would be recalled for years, so a chat
 * turn stores a distilled fact instead - or nothing at all.
 *
 * Three rules shape this module, and they are the owner's:
 * - what he asked about once and never again is not a memory;
 * - another person's private life is not his memory to keep;
 * - anything that is not one clean fact under the cap is treated as "no", because
 *   a slightly missed fact is survivable and a garbled one poisons recall forever.
 */

/** A message worth spending a model call on. Cheap, deterministic, no guessing. */
const FIRST_PERSON = /(?:^|[\s،.])(?:أنا|انا|عايز|عاوز|محتاج|بحب|حب|قررت|بدأت|بدات|بشتغل|شغال|ناوي|ناوى|بفكر|فكرت|خطط|مشروعي|شركتي|مراتي|ولادي|أمي|امي|أبويا|ابويا|صاحبي|مديري)/u;
const PURE_QUESTION = /^[\s]*(?:ايه|إيه|ليه|ازاي|إزاي|امتى|إمتى|فين|مين|هل|كام|ينفع|ممكن)\b/u;

/** Acknowledgements and fillers carry no fact, whatever their length. */
const ACK = /^(?:ايوه|أيوه|ايوة|تمام|ماشي|خلاص|اوك|أوك|طيب|حاضر|بص|طب|يعني|اه|أه|لأ|لا)[\s،.,!]/u;

export function shouldDistill(message: string): boolean {
  const text = String(message ?? "").trim();
  if (text.length < 25) return false;
  if (ACK.test(text)) {
    // "ايوه تمام خلاص انا موافق على كده" is an agreement, not a fact: once the
    // acknowledgement words are removed there is nothing left worth a model call.
    const rest = text.replace(/^(?:ايوه|أيوه|ايوة|تمام|ماشي|خلاص|اوك|أوك|طيب|حاضر|بص|طب|يعني|اه|أه)[\s،.,!]*/u, "").trim();
    if (rest.length < 20) return false;
  }
  if (text.length > 4000) return false;
  if (PURE_QUESTION.test(text)) return false;
  return FIRST_PERSON.test(text);
}

export const DISTILL_SYSTEM_PROMPT = [
  "أنت تستخرج حقائق دائمة عن صاحب الحساب من رسالة واحدة كتبها.",
  "",
  "اكتب حقيقة واحدة فقط، بصيغة الغائب، عن صاحب الحساب، تكون مفيدة بعد شهر من الآن. أمثلة على ما يستحق الحفظ: حاجة بيبنيها أو بيشتغل عليها، قرار أخده، شيء عايزه أو ناويه، شخص مهم في حياته، تفضيل ثابت، معلومة عن شغله أو بيته أو صحته.",
  "",
  "ماتحفظش: تحيات، موافقة، كلام مجاملة، سؤال، طلب مؤقت لمرة واحدة، تفاصيل بتتغير كل يوم، حاجة سأل عنها مرة ومارجعش ليها، تفاصيل خاصة عن حد تاني (الناس اللي بيتكلم عنهم مش ذاكرته هو)، أي سر أو مفتاح أو رقم حساب، أو أي حاجة قلتها إنت في الرد.",
  "",
  "اكتب سطر واحد، أقل من ١٤٠ حرف، بالمصري، يبدأ بـ «صاحب الحساب» أو باسمه. لو مفيش حقيقة تستحق الحفظ، اكتب كلمة واحدة: لا.",
].join("\n");

export function buildDistillUser(message: string, answer: string): string {
  return [
    `الرسالة: «${message.slice(0, 2000)}»`,
    `ردك السابق: «${answer.slice(0, 600)}»`,
  ].join("\n");
}

/** Anything that is not one clean fact is a "no". */
export function parseDistilledFact(raw: string | null | undefined): string | null {
  let text = String(raw ?? "").trim();
  if (!text) return null;
  text = text
    .replace(/^[-*•\s]+/u, "")
    .replace(/^«|»$/gu, "")
    .replace(/^"+|"+$/g, "")
    .trim();
  if (!text) return null;
  if (text.includes("\n")) return null;
  if (/^(?:لا|لأ|لا يوجد|none|no)$/iu.test(text)) return null;
  if (text.length > 140) return null;
  // It has to be about him, in the third person. A memory written in his own voice
  // is a sentence the model would later believe he said.
  if (!/^(?:صاحب الحساب|إسلام|اسلام)/u.test(text)) return null;
  if (/(?:^|\s)(?:أنا|انا)(?:\s|$)/u.test(text)) return null;
  return text;
}
