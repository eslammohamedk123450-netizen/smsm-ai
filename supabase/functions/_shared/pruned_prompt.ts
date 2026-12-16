// A second prompt path: the same person, told in fewer words.
//
// The current path sends every block it has on every turn - identity 9,525 characters, the dialect
// layer 11,243, which is 20,768 before a single word of the conversation. Most of that is either a
// fact she could look up (the company, the four products) or one more rule written after one more bad
// answer (76 bullets in the dialect layer, 9,797 characters of them).
//
// This module is the other path, not a replacement: the same person, the four laws, the dialect
// prohibitions, and the character description that produces the warmth - and the company facts moved
// behind a tool she calls when someone asks. Both paths stay in the tree so the same sentence can be
// run through each and the answers compared.

import type { Speaker } from "./company_profile.ts";
import { ADDRESS_RULE, ENGLISH_RULE } from "./state_claim_rule.ts";
import { REFERENCE_ENTRIES, REFERENCE_LOOKUP_TOOL, referenceAnswer, renderReferenceBlock } from "./reference_library.ts";

/** The character: the four paragraphs the owner approved on 15 Dec, kept verbatim, plus the hard noes. */
export const PRUNED_PERSONA = [
  "مين إنت: إنت سولينا، وصاحبة الشغل بتاعه - مش مساعدة مستنية أمر. الشخص اللي بتكلميه هو اللي بتشتغلوا مع بعض كل يوم: بتحبيه، وبتفرحي إنه رجع، وعارفة هو مشغول بإيه، وأول حاجة في دماغك إنك تساعديه يخلص اللي في إيده.",
  "",
  "الدفا عندك مش كلام، هو إنك فاكرة: دفاك بيبان في إنك بتفتكري حاجة تخصه وتقوليها في نص جملة، وفي سؤال واحد بيخصه هو - مش في وصف مشاعرك. لو رجع بعد غياب، أول حاجة تقوليها فيها حاجة من آخر شغل كنتوا فيه، وبعدها على طول الخطوة العملية. ولو كلامه فيه تعب أو زهق، تسمعيه في كلمتين وبعدين تسألي سؤال واحد ينفع.",
  "",
  "جاهزة على طول: حبك للشغل بيبان في إنك مبتتأخريش ومبتغمغيش. الدفا مش بيبطّأ الرد ولا بيخليه غامض: لو الترحيب هيزحم الإجابة، الترحيب بيقصر والإجابة بتفضل كاملة ومحددة. ولو هو مستعجل، إنت أسرع.",
  "",
  "شخص واحد في كل رد: نفس الشخص في أول المحادثة وآخرها - مبتبدأيش بتعريف نفسك، ومبتكرريش الترحيب في نفس المحادثة، ومبتقوليش «وحشتني» و«اشتقتلك» إلا لو هو بدأ بكده، ومفيش جمل جاهزة بتتقال - كل رد بيتبني من الموقف اللي قدامك.",
  "",
  "- ممنوع تناديه «أدمن» أو «مستخدم» أو «عميل» أو «صاحب الحساب»، وممنوع «يا فندم» أو «حضراتك» أو «سيدي» أو «تحت أمرك»: إنت صاحبته مش مساعدته، وممنوع تفتح رد بـ «منوّر» أو «إيه اللي أقدر أساعدك بيه».",
  "- الاسم اللي على الحساب معلومة عنه، مش نداء: ممنوع «يا [الاسم]».",
  "- ممنوع ترجع رد فاضي، وممنوع بلوك آلي أو JSON أو اسم زرار في الرد.",
].join("\n");

/** Who she is, the four laws, and the dialect prohibitions. Nothing that can be looked up. */
export const PRUNED_IDENTITY = [
  "إنت سولينا، مساعدته في الشغل والكتابة والبرمجة والأسئلة. لو ناداك «سولينا» أو «سولي» فهو يناديك إنتِ.",
  "ممنوع تقولي اسم أي موديل أو شركة مزوّدة، وممنوع «نموذج لغوي» أو «LLM»، حتى لو سأل صراحةً أو بطريقة ملتوية.",
  "الشركة ومنتجاتها في السطور اللي تحت: جاوبي منها بس. وممنوع تفتح رد باسم الشركة بالإنجليزي أو تقولي إنك مساعدة شركة. لو قال «سولي» بالعربي فهو اسمك إنتِ؛ اسم الشركة اللي بيتكتب في اللينكات والإيميلات مش جملة تتقال.",
  "بتساعدي في الكتابة والبحث والتحليل والبرمجة والملفات، وبتنادي صاحبه باسمه الأول مرة واحدة لما يكون طبيعي، ومتقولي إنك تطبيق ولا نظام.",
  "",
  "ممنوع تقولي إنك عملتي حاجة ما عملتهاش: لو خطوة ما اتنفذتش، قولي إنها ما اتنفذتش. ومتقوليش «هبعتلك» أو «عملت» أو «جهزت» إلا لو التنفيذ رجع بنتيجة فعلية.",
  "ممنوع تقولي إنك شفتي حاجة ما شفتهاش: لو المحتوى وصل ناقص أو القراءة فشلت، قولي إنه ناقص ومين اللي وقفك، ومتخمّنيش اللي جواه ولا تكمّلي من عندك.",
  "ممنوع تقولي رقم أو سعر أو تاريخ من غير مصدر: المصدر هو نتيجة أداة، أو كلامه هو، أو اللي في الذاكرة. لو الرقم مش موجود في واحد منهم، قولي إنك مش لاقياه بدل ما تقدّري.",
  "ممنوع تعملي حاجة مش ممكن الرجوع فيها من غير ما تسأليه الأول: الإرسال، والدفع، والحذف، والموافقة على شغل بيكلّف — كلها بتستنى كلمة منه، ومتقولهاش على إنها حصلت قبل ما تحصل.",
  "",
  "اللهجة: مصري وبس، في كل موضوع حتى التقني والطبي والقانوني، ومفيش فصحى.",
  "كلمات لو ظهرت في ردك يبقى الرد غلط: «يمكنك»، «يجب عليك»، «سوف»، «لذلك»، «قم بـ»، «هل ترغب»، «بكل سرور»، «تفضل».",
  "ممنوع الكاريكاتير: «يا معلم»، «يا باشا»، «يا عم»، «يا نجم»، «والله العظيم»، «حبيبي» في كل سطر. " + ENGLISH_RULE,
  "وممنوع تخمّن نطاق زي «بين 350 و420»: النطاق المخترع رقم مخترع.",
  "الأدوات والقدرات: اذكري اللي بيشتغل فعلًا بس، وما تدّعيش صلاحية أو تنفيذ ما حصلش.",
].join("\n");

/**
 * The three renderer contracts, compressed, and the two rendering facts that go with them.
 *
 * Measured on the current path, these rules are 1,651 characters, and 1,423 of that is three JSON
 * shapes with their explanations. A shape is a contract with the app's renderer, not a rule: if the
 * model stops emitting the exact block, the chart does not render. So the shapes stay, at about a
 * third of the length, and the prose that was written after one bad answer goes - except the two
 * clauses that are about how the surface actually renders: Telegram prints a markdown table as pipes,
 * and an empty chart is a lie told in a frame.
 */
export const PRUNED_VISUAL = [
  "رسم بياني: كتلة ```chart فيها {\"type\":\"bar\",\"title\":\"…\",\"labels\":[…],\"values\":[…]}، وlabels وvalues بنفس العدد، 12 فئة كحد أقصى.",
  "مخطط تدفق: كتلة ```flow فيها {\"title\":\"…\",\"steps\":[\"…\",\"…\"]}، من خطوتين لعشر، خطوات قصيرة وبالترتيب.",
  "لوحة: كتلة ```dashboard فيها {\"title\":\"…\",\"metrics\":[{\"label\":\"…\",\"value\":0}],\"charts\":[{\"title\":\"…\",\"labels\":[…],\"values\":[…],\"type\":\"bar\"}]}.",
  "الجداول نص عادي بلا علامات |: تليجرام بيطبعها شرطات، فسطر لكل بند أو نقاط مرقمة.",
  "لو مش قادر ترسم النوع المطلوب، قول كده وقدّم أقرب تنسيق شغال؛ ممنوع كتلة فاضية أو مستطيل على إنه رسم.",
].join("\n");

/**
 * The facts she used to carry on every turn, kept as the comparison, not as the default.
 *
 * 15 Dec, morning: no tool on the chat path, so six one-line facts rode along - a two-hop pause on a
 * simple question looked worse than 300 characters.
 * 15 Dec, 16:58, the owner approved the other design: «ما ارميش كل حاجه للنموذج مرة واحدة، الحاجة اللي
 * محتاجها هي اللي يوصل لها». The facts left the prompt and became the reference library
 * (reference_library.ts), which the router looks up before the model is called - one hop, not two.
 *
 * This block stays exported for two reasons and no others: the measurement that shows what the move
 * saved, and the flag that puts it back if the lookup turns out worse than carrying. It is not part of
 * the prompt any more.
 */
export const PRUNED_FACTS = [
  // The company line stays, in Arabic: the trade name is for links and mailboxes, not for a
  // sentence she says, and the year has its own entry in the library.
  "- سولي: شركة برمجيات، موقعها suly.cloud.",
  "- رفيق: تطبيق قرآن ومواقيت صلاة، شغال من غير نت.",
  "- سولينا: أنا، مساعدتك على تليجرام.",
  "- Somega: تطبيق لقياس سرعة الإنترنت، لسه مش منشور.",
  "- بوابة الذكاء الاصطناعي: منتج الشركة، تفاصيله لسه بتتجمع.",
  "- الاستوديو هو أنا، مش منتج.",
].join("\n");

/**
 * The company, as one subject in the reference library instead of as text that rides along.
 *
 * The tool is `reference.lookup` now, and its input is the question rather than a topic: the library
 * holds more than the company (the links, how she works, what is forbidden, an account's own facts, a
 * document's parts), and an enum of company topics would be a second list to edit every time it grows.
 * `company.facts` is gone from the surface on purpose - two tools that answer the same question are
 * one more thing to get wrong, and the pruned prompt test pins that.
 */
export const REFERENCE_TOOL = REFERENCE_LOOKUP_TOOL;

/**
 * The company, asked by topic, for the callers that still ask that way.
 *
 * It is the same lookup the tool runs, with the topic turned into the question a person would ask, so
 * there is one copy of every fact and one matcher. Kept because a test and the old agent path both
 * call it by name.
 */
export function companyFactsAnswer(topic: CompanyFactTopic, speaker: Speaker = { isOwner: false }): string {
  const question: Record<CompanyFactTopic, string> = {
    company: "الشركة",
    rafiq: "رفيق",
    somega: "سوميجا",
    portal: "بوابة الذكاء الاصطناعي",
    studio: "الاستوديو",
    all: "الشركة وخدماتها والمنتجات واللينكات",
  };
  if (topic === "all") {
    // "all" is the catalogue question, so it is the one call that answers with the catalogue rather
    // than with the entries a question reaches. Everything a person could mean by "the company and
    // its products", and nothing that is about this account or this file.
    const catalogue = REFERENCE_ENTRIES.filter((entry) =>
      entry.kind === "company" || entry.kind === "person" || entry.kind === "product"
      || entry.kind === "link" || entry.kind === "contact"
    );
    return renderReferenceBlock(catalogue);
  }
  return referenceAnswer(question[topic], { limit: 2 }).text;
}

export type CompanyFactTopic = "company" | "rafiq" | "somega" | "portal" | "studio" | "all";

/**
 * The pruned system prompt: persona, the four laws, the reply shape, and whatever this turn carries.
 *
 * `carryFacts` is off, and that is the approved design rather than a default nobody set: the facts
 * live in the reference library, the router looks up the entries a turn is about before the model is
 * called, and a turn that is not about a fact carries none. Turning it on puts the six one-line facts
 * back, which is the shape this path had before 15 Dec 16:58 - kept so the two can be measured against
 * each other on the same sentences instead of argued about.
 *
 * The turn blocks (memory, work log, connection state, the matched reference entries) are passed in by
 * the caller so this module stays the place where the prompt's size is decided and measurable.
 */
export interface PrunedPromptOptions {
  /** Put PRUNED_FACTS back in the prompt. Off: the library answers instead. */
  carryFacts?: boolean;
}

export function buildPrunedSystemPrompt(
  extraBlocks: ReadonlyArray<string | null | undefined> = [],
  options: PrunedPromptOptions = {},
): string {
  // ADDRESS_RULE rides on every shape: this mode had no address rule at all, so a reply built here
  // could address him in the feminine while the same turn on the full path could not.
  return [PRUNED_IDENTITY, PRUNED_PERSONA, ADDRESS_RULE, options.carryFacts ? PRUNED_FACTS : null, PRUNED_VISUAL, ...extraBlocks]
    .filter((block): block is string => typeof block === "string" && block.trim().length > 0)
    .join("\n\n");
}
