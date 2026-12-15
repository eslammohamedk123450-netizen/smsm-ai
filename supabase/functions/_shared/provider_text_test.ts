import { findProviderText } from "./provider_text.ts";

Deno.test("the 503 body that reached him tonight is caught", () => {
  const body = '{"error":{"message":"في ضغط عالي على خدمة الذكاء الاصطناعي دلوقتي — جرّب تاني بعد شوية. فريقنا اتبلّغ."}}';
  const hit = findProviderText(body);
  if (!hit) throw new Error("a pasted provider error body must be caught");
});

Deno.test("a status code inside an answer is caught however it is worded", () => {
  for (const text of [
    "provider_http_503",
    "Provider error: provider_http_429",
    "insufficient_quota: your credit is exhausted",
    "rate limit exceeded for this model",
  ]) {
    if (!findProviderText(text)) throw new Error(`should be caught: ${text}`);
  }
});

Deno.test("a real answer that mentions an error is left alone", () => {
  const answer = [
    "الخطأ اللي في اللوج ده معناه إن الـ rate limit بتاع المزود خلص، وده مش عيب في الكود.",
    "السبب إن الطلبات كتير في الدقيقة الواحدة، والحل إنك تزود الفاصل بينهم أو ترفع الحد من لوحة المزود.",
    "لو حابب، أقدر أعملك جدول يوزّع الطلبات على الدقيقة كلها بدل ما تروح مرة واحدة، وأقدر كمان أقرا الرد كامل لو تحب.",
    "وده هيفضل شغال معاك حتى لو عدد الطلبات زاد بعد كده، لأن التوزيع بيحصل قبل ما الطلب يتبعت أصلاً للمزود.",
  ].join(" ");
  if (findProviderText(answer)) throw new Error("an explanation of an error is not a provider talking");
});

Deno.test("an ordinary answer is never touched", () => {
  for (const text of [
    "حاضر، هحسبهالك دلوقتي.",
    "الملف اللي بعته فيه ٣ فصول، وأول فصل بيتكلم عن التخطيط.",
    "المشروع اتأخر أسبوعين لأن المورد ماجاش في الميعاد.",
  ]) {
    if (findProviderText(text)) throw new Error(`must not be caught: ${text}`);
  }
});
