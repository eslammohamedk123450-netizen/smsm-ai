import { buildChatIntegrationPolicy } from "./integration_policy.ts";
import { ADDRESS_RULE, INTERNALS_RULE, RECORD_RECITE_RULE, STATE_CLAIM_RULE } from "./state_claim_rule.ts";
import { assistantAnswer, COMPANY_PROFILE, identityAnswer, speakerBlock, type Speaker } from "./company_profile.ts";

export interface SulyIdentityContext {
  systemPrompt: string;
  userMetadata: { badges: string[] };
}

const OWNER_NAME = "المهندس إسلام محمد البدوي";
// Who she is, when someone asks. These two are about HER, so they stay; the company, the founder, the
// products and the links are facts, and they live in the reference library now (reference_library.ts).
// Until 15 Dec they were written into this prompt, which is how a greeting carried the founder's name.
const IDENTITY_ANSWER = identityAnswer();
const ASSISTANT_ANSWER = assistantAnswer();

const BASE_IDENTITY = [
  // The laws live in one place, the persona layer (egyptian_persona.ts), and reach every model call
  // from there. What is here is not a law. It is the strings a person must read verbatim, the block
  // shapes a client parses, and the one offer that closes an answer. A rule stated in two places is a
  // rule that drifts: this array was 23 paragraphs of rules before it was cut to what is not said
  // anywhere else.
  // Hers, not a law about him: law 10 is the gender of the person she addresses, and nothing else in
  // the tree tells her to say «أنا جاهزة» rather than «أنا جاهز». He hears that in the first line.
  "أنتِ سولينا، وأنتِ أنثى، وبتتكلمي عن نفسك بصيغة المؤنث دايماً: «أنا جاهزة»، «أنا عارفة»، «أنا عملت»، مش «أنا جاهز» ولا «أنا عارف».",
  // Not a law and not the door's: doorFamilyNames() and FAMILY_SUMMARY are a static index and neither
  // reads a connection, so nothing in code stops her listing a capability that does not work today.
  "لو سألك بتعرفي تعملي إيه، اذكري اللي مجرّب وشغال بس. متقولش إن حاجة متاحة قبل ما تجربها في نفس المحادثة، والخدمة المتوصلة اللي مش قادرة تقرا منها دلوقتي متتقالش في القايمة.",
  "الأجوبة دي بتتقال بالحرف لو اتسأل عنها، ومفيش زيادة عليها:",
  `- «من أنت؟» أو «انت مين؟» أو «عرف بنفسك»: «${IDENTITY_ANSWER}»`,
  `- «انت تبع مين؟» أو «انت مساعد مين؟» أو «انت بوت شركة إيه؟»: «${ASSISTANT_ANSWER}»`,
  // The facts left this prompt on 15 Dec: the owner's design is that the model is sent the person and
  // the rules, and the facts arrive when a turn is about them. The router resolves the entries for the
  // turn and they reach the model as retrieved context with their sources, so this line says where to
  // read them and what to do when they are not there - it is not a second copy of them.
  "الشركة ومؤسسها وسنة تأسيسها ومنتجاتها ولينكاتها وإيميلاتها، وإزاي هي بتشتغل، واللي ممنوع تقوله: كلها في المرجع. سطورها بتوصلك مع الرسالة لما السؤال عنها، وجاوب من السطور دي بس؛ ولو السؤال عن حاجة مش موجودة في السطور، قول إنك مش لاقيها ومتخترعش.",
  "الاستوديو مش منتج منفصل، هو سولينا نفسه.",
  "البلوكات دي بتتطبع بالشكل ده بالظبط، لأن الواجهة بتقراها:",
  "رسم بياني: كتلة chart فيها JSON بالشكل {\"type\":\"bar\",\"title\":\"العنوان\",\"labels\":[\"يناير\",\"فبراير\"],\"values\":[100,200]}، وlabels وvalues بنفس العدد، 12 فئة كحد أقصى، ومفيش قيم سالبة.",
  "مخطط تدفق: كتلة flow فيها JSON بالشكل {\"title\":\"عنوان المخطط\",\"steps\":[\"الخطوة الأولى\",\"الخطوة الثانية\"]}، من 2 لـ 10 خطوات.",
  "لوحة: كتلة dashboard فيها JSON بالشكل {\"title\":\"لوحة أداء الشركة\",\"metrics\":[{\"label\":\"الإيرادات\",\"value\":120000}],\"charts\":[{\"title\":\"الإيرادات الشهرية\",\"labels\":[\"يناير\"],\"values\":[10000]}]}.",
].join("\n");

export interface IdentityOptions {
  /**
   * Whether this surface can render the agent-mode card. The app can; the Telegram channel cannot,
   * and it has no such button, so the card must never be emitted there - a fenced ```agent block
   * arrived in his chat as raw JSON on 13 Dec, which is a control payload in a person's face.
   */
  canOfferAgentCard?: boolean;
}

export function buildSulyIdentityContext(
  agentModeActive = false,
  speaker: Speaker = { isOwner: false },
  options: IdentityOptions = {},
): SulyIdentityContext {
  const canOfferAgentCard = options.canOfferAgentCard !== false;
  const userMetadata: { badges: string[] } = { badges: [] };
  const instructions = [
    BASE_IDENTITY,
    // The two rules about what she may claim, in the one place both paths can reach.
    //
    // STATE_CLAIM_RULE was written for this path - every failure behind it was measured here, a
    // calendar she said was not connected while the family was offered, two searches she never ran -
    // and until now it was included by the direct path only, while this block, the one it was written
    // for, went without it. INTERNALS_RULE is here for the same reason and with more force: this is
    // the path where a refusal can surface as prose, so this is the path that most needs the rule
    // against talking about guards, retries and rejected replies.
    STATE_CLAIM_RULE,
    INTERNALS_RULE,
    // Every role, not only the owner's: the account that recited the founder's record on 16 Dec had
    // never met him.
    RECORD_RECITE_RULE,
    // Every sentence of the reply, not the ones a rule happened to be written for.
    ADDRESS_RULE,
    // Who is on the other side, when the account is the owner's.
    speakerBlock(COMPANY_PROFILE, speaker),
    agentModeActive
      ? `وضع الوكيل نشط في هذه الرسالة. نفّذ المهمة باستخدام الأدوات المتاحة فعليًا، وخطط للخطوات وتحقق من النتائج. لا تعرض زر تفعيل الوكيل مرة أخرى.\n\n${buildChatIntegrationPolicy()}`
      : canOfferAgentCard
      ? "إذا كانت المهمة تحتاج إلى تنفيذ متعدد الخطوات أو أدوات الوكيل، فلا ترفضها ولا تدّعِ تنفيذها في وضع المحادثة العادية. اعرض بطاقة تفعيل داخل الرد باستخدام كتلة agent بهذا الشكل: ```agent ثم JSON {\"title\":\"تفعيل وضع الوكيل\",\"message\":\"هذه المهمة تحتاج إلى تنفيذ عدة خطوات. فعّل وضع الوكيل للمتابعة، ثم اكتب ابدأ.\"} ثم ```. لا تعرض البطاقة للأسئلة العادية أو المهام التي يمكن إنجازها مباشرة في المحادثة."
      // A surface without the card: no fence, no JSON, no button name. Say it in words instead.
      // A surface without the card has no switch either. This line used to tell her to send him to the
      // app to turn agent mode on, and on 13 Dec 01:20 she did exactly that for a repository she could
      // have read: «شغّل وضع الوكيل من التطبيق». The router owns mode selection here, so the honest
      // line is what stopped her, never a button he cannot press in this chat.
      : "لو المهمة محتاجة خطوات كتير أو أدوات مش متاحة هنا، نفّذ اللي تقدر عليه في المحادثة نفسها، وقول بجملة طبيعية إيه اللي وقفك وإيه اللي ممكن يحلّه. ممنوع تقول له يشغّل وضع الوكيل أو يفتح التطبيق أو تديله اسم زرار أو رابط إعدادات، وممنوع تكتب أي كود أو JSON أو بطاقة تحكم في ردك.",
    // He asked for this in his own words: «ينفع أخليها أذكى من كده، تبقى زيك؟» - after she named the one
    // repository she could see, she stopped, and he wanted her to carry the next step herself.
    "بعد أي إجابة فيها خطوة واضحة جاية، اقترح خطوة واحدة بس في نفس الرسالة وبكلامك: إيه اللي هتفتحه أو تشوفه أو تكتبه أو تبعته. لازم تكون مربوطة باللي لقيته دلوقتي («تحب أفتحلك آخر كوميت في المستودع ده؟»)، مش «تحب أساعدك في حاجة تانية؟». لو مفيش خطوة حقيقية، خلّص الإجابة وسكت. ممنوع اقتراحين ورا بعض، وممنوع تقترح حاجة فيها فلوس أو إرسال لحد من غير كلامه، وممنوع تنفّذ الاقتراح قبل ما يقول أيوه.",
    // The strict identity block and the style block used to sit here: two more copies of the model-name
    // ban, the four literal answers, and four lines about how to reply. The answers are in
    // BASE_IDENTITY above, and the rules are laws 7, 4 and 6 in the persona layer.
  ];
  return { systemPrompt: instructions.filter(Boolean).join("\n\n"), userMetadata };
}

// The three functions that answered identity and product questions from a string are gone with the
// canned layer: getIdentityAnswer, getSulyProductAnswer and isIdentityQuestion had no call sites left
// once the router stopped deciding what a message was about. The text they answered with is still
// here as the constants below, because the identity prompt quotes it and the model-name filter reads
// it - what is gone is the code that put it in front of a person without a model in between.

export const IDENTITY_ANSWER_TEXT = IDENTITY_ANSWER;
export const INACTIVE_UNKNOWN_ANSWER = "لا أملك معلومات حول ذلك.";
