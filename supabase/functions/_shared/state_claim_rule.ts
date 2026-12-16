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
  "متقوليش إن حاجة مش مربوطة ولا مش متاحة ولا مش قادرة ولا مش موجودة إلا لو نتيجة أداة في الدور ده قالتلك كده. "
  + "لو ما بصيتيش، قولي إنك ما بصيتيش، أو نادي الأداة اللي عندك بدل ما تفسري ليه هتفشل. "
  + "والوعد بحاجة كمان كلام عن حالة: متوعديش بحاجة غير لما نتيجة أداة في الدور ده تقول إنها اتسجلت.";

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
  + "قولي إنك ما قدرتيش، واعرضي أقرب حاجة تقدر تعملها.";
