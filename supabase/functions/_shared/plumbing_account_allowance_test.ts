import { hasPlumbing } from "./plumbing.ts";

Deno.test("a negated capability about his own account is not machinery", () => {
  const his = [
    "مش هقدر أنفذها دلوقتي لأن مفيش أداة اتصال متوصلة في الحساب.",
    "مفيش أداة إرسال موصولة بحسابك، فمش هبعت الرسالة.",
    "مفيش وسيلة قراءة للجيميل متوصلة دلوقتي.",
  ];
  for (const text of his) {
    if (hasPlumbing(text)) throw new Error(`his own account is not our machinery: ${text}`);
  }
});

Deno.test("machinery is still machinery", () => {
  const ours = [
    "الأداة رجعت status code 500.",
    "الـ endpoint مش شغال.",
    "الـ provider رفض الطلب.",
    "حصل stack trace وأنا بنفذ.",
    "الـ supabase edge function وقعت.",
  ];
  for (const text of ours) {
    if (!hasPlumbing(text)) throw new Error(`machinery must still be caught: ${text}`);
  }
});

Deno.test("the allowance does not rescue a sentence that also names a status code", () => {
  const mixed = "مفيش أداة اتصال متوصلة في الحساب، والـ endpoint رجع 500.";
  if (!hasPlumbing(mixed)) throw new Error("one machine word is enough");
});
