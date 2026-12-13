import { assertEquals } from "jsr:@std/assert@1";
import { asksForSensitivePaste, findUnrunActionClaim, sensitivePasteReply, unrunActionReply } from "./action_claims.ts";

Deno.test("a claim that no tool backed is found", () => {
  for (const said of [
    "بعتلك الإيميل دلوقتي.",
    "تم إرسال الرسالة لسامي.",
    "حجزتلك الميعاد بكرة الساعة 5.",
    "ربطت حسابك بجيميل خلاص.",
    "I have sent the email to Sami.",
  ]) {
    assertEquals(findUnrunActionClaim(said) !== null, true, said);
  }
});

Deno.test("a request, and ordinary talk, are not claims", () => {
  for (const said of [
    "خلي بالك تبعت لسامي رسالة يقول فيها إني هتأخر",
    "ابعت ايميل لسامي",
    "الايميل بقى بيزهقني اليومين دول",
    "مساء الخير، عامل إيه؟",
    "فكرت في اللي قلته وده رأيي",
  ]) {
    assertEquals(findUnrunActionClaim(said), null, said);
  }
});

Deno.test("the replacement never claims anything ran", () => {
  const reply = unrunActionReply();
  assertEquals(findUnrunActionClaim(reply), null);
  assertEquals(reply.includes("ما نفّذتهاش"), true);
});

Deno.test("asking him to paste secrets or his mail is caught", () => {
  for (const said of [
    "ابعتلي الرسالة أو محتواها وأنا أساعدك فيها.",
    "اكتب كلمة السر هنا وأنا هدخل.",
    "الصق كود الدخول اللي وصلك.",
    "Please paste the verification code here.",
  ]) {
    assertEquals(asksForSensitivePaste(said), true, said);
  }
  for (const said of [
    "مساء الخير، عامل إيه؟",
    "الحساب مش مربوط دلوقتي، واللينك ده بيفتح صفحة تسجيل الدخول.",
    "أقدر أقرأ من بريدك وألخص اللي فيه بعد الربط.",
  ]) {
    assertEquals(asksForSensitivePaste(said), false, said);
  }
  assertEquals(asksForSensitivePaste(sensitivePasteReply()), false);
});
