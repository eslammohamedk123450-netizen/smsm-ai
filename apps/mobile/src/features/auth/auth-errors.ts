export type AuthAttempt = "signin" | "signup";

export function mapAuthError(error: unknown, attempt: AuthAttempt = "signin"): string {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const normalized = message.toLowerCase();

  if (
    normalized.includes("cancel") ||
    normalized.includes("access_denied") ||
    normalized.includes("user denied") ||
    normalized.includes("authentication session was cancelled")
  ) {
    return "تم إلغاء تسجيل الدخول باستخدام Google.";
  }
  if (normalized.includes("timed out") || normalized.includes("timeout") || normalized.includes("request_timeout") || normalized.includes("504")) {
    return "استغرق الاتصال بخدمة المصادقة وقتًا أطول من المتوقع. قد يكون الطلب اكتمل بالفعل؛ افحص بريدك أو جرّب تسجيل الدخول قبل إنشاء الحساب مرة أخرى.";
  }
  if (normalized.includes("not confirmed") || normalized.includes("email_not_confirmed") || normalized.includes("email not confirmed")) {
    return "لم يتم تأكيد هذا البريد الإلكتروني بعد. تحقّق من رسالة التأكيد في بريدك ثم حاول مجددًا.";
  }
  if (
    normalized.includes("invalid otp") ||
    normalized.includes("invalid token") ||
    normalized.includes("token has expired") ||
    normalized.includes("otp_expired") ||
    normalized.includes("otp is expired") ||
    normalized.includes("verification code")
  ) {
    return "رمز التحقق غير صحيح أو انتهت صلاحيته. راجعه أو اطلب رمزًا جديدًا.";
  }
  if (
    normalized.includes("rate limit") ||
    normalized.includes("too many requests") ||
    normalized.includes("over_email_send_rate_limit") ||
    normalized.includes("email rate limit")
  ) {
    return "أرسلت طلبات كثيرة خلال وقت قصير. انتظر قليلًا ثم حاول مجددًا.";
  }
  if (normalized.includes("user not found") || normalized.includes("no user found")) {
    return "لا يوجد حساب بهذا البريد الإلكتروني. أنشئ حسابًا أولًا ثم سجّل الدخول.";
  }
  // The account is created by the auth service before its confirmation email is
  // sent, so this failure is about delivery, not about what the person typed.
  if (normalized.includes("confirmation email") || normalized.includes("error sending") || normalized.includes("smtp")) {
    return "تعذّر إرسال رسالة تأكيد الحساب الآن. جرّب مرة أخرى بعد قليل، أو أنشئ الحساب بحساب Google.";
  }
  if (attempt === "signup") {
    return "تعذّر إنشاء الحساب. تحقّق من البيانات والاتصال ثم حاول مجددًا.";
  }
  return "تعذّر إكمال تسجيل الدخول. تحقّق من البيانات والاتصال ثم حاول مجددًا.";
}
