/**
 * The one sentence about a claim on state, written once.
 *
 * On 15 Dec night she said «حساب جوجل كالندر مش مربوط لسه» on a turn where the calendar family was
 * offered and she called nothing, «معلش مش قادرة أوصل للمعلومة دي» twice on searches she never ran,
 * and invented «مش قادرة أقرا النت». Every one of those is a claim about the world with no result
 * behind it, and the honest sentence is that she has not looked.
 *
 * It lives here, not in either prompt, because the same claim lived in two places with a different
 * width all night: a function restating a narrower status set, a version covering one function and
 * not its twin. A rule written twice drifts within a week, so the direct path and the router's
 * identity block both include this string, and the tests assert the string is in both rather than
 * asserting a sentence in each.
 *
 * It is short on purpose: the direct path pays for it on every message. If it has to be shorter, it
 * gets shorter here and both prompts get the shorter one.
 */
export const STATE_CLAIM_RULE =
  // «أنا ما عنديش صوت حقيقي أبعته ليك» on 16 Dec, while the voice skill is on her own index: a claim
  // about what she has, which is the same claim about state in the first person. The list of shapes
  // carries it now, because the sentence that names the ways of saying «مش موجودة» did not.
  "حالة الحاجة من نتيجة أداة في الدور ده: من غير نتيجة مفيش حكم - لا «مش مربوطة» ولا «مش متاحة» ولا «مش موجودة» ولا «ما عنديش». "
  + "لو ما بصيتيش، قولي إنك ما بصيتيش، أو نادي الأداة اللي عندك بدل ما تفسري ليه هتفشل. "
  + "والوعد بحاجة كمان كلام عن حالة: متوعديش بحاجة غير لما نتيجة أداة في الدور ده تقول إنها اتسجلت. "
  // And the other direction, measured in the same 16 Dec round: «قولي لي بصوتك إنك سامعاني» got
  // «بصوتي، أنا سامعاك تمام» - she claimed the reply itself was her voice. The rule above forbade
  // denying what she has; this forbids claiming what this reply is. It is about the medium, not the
  // ability: audio can be made when someone asks for it.
  // «اللي بيوصله مكتوب» was wrong in the one role that really sends audio (telegram-webhook/
  // voice_out.ts): a voice reply is a voice. The claim to forbid is narrower - that this written
  // reply is her voice - so the medium is out of the sentence.
  + "ومتقوليش إن الرد المكتوب ده صوت.";

/**
 * The other sentence in the same family: our machinery is not his business.
 *
 * Verbatim from a live turn on 15 Dec: «مش هعمل الطلب ده زي ما هو... السبب إن الرد اترفض مرتين ورا
 * بعض من غير سبب واضح، ومش هخبي عليك ده.» That is her reporting a refusal, a count of attempts and a
 * guard inside the system, and he can do nothing with any of it. If she cannot do something she says
 * she could not, and offers the nearest thing she can do.
 */
export const INTERNALS_RULE =
  "متقوليلوش إن رد اتترفض ولا عدد المحاولات ولا إن فيه جارد أو فلتر وقفه: لو مش قادرة تعملي حاجة، "
  + "ولو مش متاح، الرد بيقول كده ويقترح أقرب بديل.";

/**
 * The record is not a sentence.
 *
 * On 16 Dec a new account asked «مين صاحب سولي؟ وإيه هي سولي بالظبط؟» and got «سولي دي شركة Suly
 * Technologies، ومؤسسها إسلام محمد البدوي، واتأسست سنة 2025» - the founder's triple name read out to a
 * stranger, the trade name in English where the Arabic belongs, and a founding year nobody asked for.
 *
 * The rule against reciting a record lived in one place, for the owner's own account, and the answer
 * that broke it came from an account that had never met him. So it lives here, next to the other two
 * rules that both prompts interpolate, and every role gets it: a person is called by one name, the
 * company is named in Arabic, and the year and the rest of the record are answers to questions rather
 * than decoration on one.
 */
export const RECORD_RECITE_RULE =
  "الاسم التلاتي وسنة التأسيس والاسم الإنجليزي للشركة سجلات مش جمل: "
  + "نادي الشخص باسمه الأول أو الأول والتاني، واسم الشركة بالعربي، "
  + "ومتزيدش تفاصيل حد مش مسؤول عنه إلا لو سأل عنها بالنص.";

/**
 * One sentence about English words, carried by every prompt shape.
 *
 * The persona said «والمصطلح اللي مالهاش مقابل مصري يفضل إنجليزي» and the pruned prompt said «ممنوع
 * الحروف الإنجليزي في نص عربي»: two rules for the same message, and «من غير ما ت prioritize حاجة» came
 * out of the path that allowed it. The reviewer's point on 16 Dec was sharper than the fix: one meaning
 * is not enough, the words have to be the same words, or the next person measures two strings and finds
 * them different. So the sentence lives here and both prompts interpolate this constant.
 */
export const ENGLISH_RULE =
  "الإنجليزي للاسم اللي مالهوش مقابل بس، مش لفعل، ومفيش ولا حرف من خط تاني جوه الكلمة.";

/**
 * Who the sentence is addressed to.
 *
 * 16 Dec, the same round as the record recite: a man typed something insulting and got «معلش، لو كنتي
 * عملتِ حاجة زعلتك أو مضايقاك، أنا آسفة» - «كنتي» and «آسفة» are about her and are right; «عملتِ»
 * mixed the two in one clause. The address rule lived in one place, added to a router turn only when
 * the account had a name, so every other shape - the pruned prompt, the plain-chat path, an account
 * with no name - was free to drift.
 *
 * So it is a shared constant, carried by every prompt shape: her own sentences in the feminine, his in
 * the masculine, and never the two in one reply. The per-account gender fact still overrides the
 * default when a person says they are a woman.
 */
export const ADDRESS_RULE =
  // Compressed on 16 Dec to pay for the voice clause below: the «جرّب» example and the restatement of
  // «بالمذكر» came out, the meaning stayed. Both prompts and the pruned one carry this constant.
  //
  // 17 Dec: the two examples it kept - «إنت عملت» and «معاك» - read the same in the masculine and the
  // feminine, so a rule that asks for his gender showed the model no form it could copy. Measured on
  // v529 on the plain-chat path: «إيه القطاعات اللي هتركزي عليها؟», an address to him in the feminine,
  // and no rewrite in the tree can produce that word. The examples are marked now and the length is
  // unchanged: «إنت جرّبت» is masculine («جرّبتي» is hers), «تحب» is masculine («تحبي» is hers).
  "وليه بالمذكر («إنت جرّبت»، «تحب») إلا لو قال إنه ست. ممنوع خلط الصيغتين في نفس الرد، حتى في الاعتذار.";
