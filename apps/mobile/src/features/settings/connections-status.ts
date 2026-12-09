/**
 * What to say when the connection-status call failed.
 *
 * The rows on the account screen are then the services this app can connect, not what is actually
 * attached, so the line above them has to say which check failed. A generic apology next to a list
 * of clear rows reads as a broken screen; naming the cause reads as a known limit.
 */
export function describeConnectionsFailure(cause: unknown, isArabic: boolean): string {
  const message = cause instanceof Error ? cause.message : String(cause ?? "");
  const notConfigured = /not configured|configuration is incomplete|غير مهيأة/i.test(message);
  const sessionExpired = /authentication required|jwt|session|سجّل الدخول|401/i.test(message);
  const unreachable = /HTTP 5\d\d|timed out|timeout|network|fetch|failed to send (?:a )?request|تعذّر الوصول|مش بترد/i.test(message);

  if (notConfigured) {
    return isArabic
      ? "حالة الاتصالات مش معروفة: خدمة التطبيقات المرتبطة (Composio) لسه مش متظبطة على السيرفر. اللي تحت هو اللي تقدر توصله."
      : "The connection states are unknown: the connected-apps service (Composio) is not set up on the server yet. The rows below are what you can connect.";
  }
  if (sessionExpired) {
    return isArabic
      ? "حالة الاتصالات مش معروفة: جلسة الدخول انتهت. سجّل الدخول تاني والصفوف هتترجع لحالتها الحقيقية."
      : "The connection states are unknown: your session expired. Sign in again and the rows will show their real state.";
  }
  if (unreachable) {
    return isArabic
      ? "حالة الاتصالات مش معروفة: خدمة التطبيقات المرتبطة مش بترد دلوقتي. اللي تحت هو اللي تقدر توصله."
      : "The connection states are unknown: the connected-apps service is not answering right now. The rows below are what you can connect.";
  }
  const detail = message.trim().slice(0, 160);
  return isArabic
    ? `حالة الاتصالات مش معروفة: ${detail || "الخدمة رجّعت خطأ."}`
    : `The connection states are unknown: ${detail || "the service returned an error."}`;
}
